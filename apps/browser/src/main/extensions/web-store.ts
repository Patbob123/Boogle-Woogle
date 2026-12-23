import { net } from 'electron'
import createWorker from './crx-worker?nodeWorker'

const SERVICE = 'https://clients2.google.com/service/update2/crx'
const MAX_DOWNLOAD = 300 * 1024 * 1024

/** The extension a Web Store page is about, or null for any other page. */
export function storeIdOf(url: string): string | null {
  const m =
    /^https:\/\/chromewebstore\.google\.com\/detail\/(?:[^/?#]+\/)?([a-p]{32})(?:[/?#]|$)/.exec(url)
  return m?.[1] ?? null
}

function service(response: 'redirect' | 'updatecheck', x: Record<string, string>): string {
  const url = new URL(SERVICE)
  url.searchParams.set('response', response)
  url.searchParams.set('acceptformat', 'crx3')
  url.searchParams.set('prodversion', process.versions.chrome ?? '')
  url.searchParams.set('x', `${new URLSearchParams(x)}&uc`)
  return url.toString()
}

/** Is `a` a later version than `b`? Versions are one to four numbers. */
export function isNewer(a: string, b: string): boolean {
  const [x, y] = [a, b].map((v) => v.split('.').map(Number)) as [number[], number[]]
  for (let i = 0; i < 4; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0)
  return false
}

/** The version in an update answer, or null when there is none. */
export function offeredVersion(xml: string): string | null {
  const tag = /<updatecheck\b[^>]*>/.exec(xml)?.[0] ?? ''
  return /\bstatus="ok"/.test(tag) ? (/\bversion="([\d.]+)"/.exec(tag)?.[1] ?? null) : null
}

/**
 * The version the store has now. We don't say which one we have: the service then answers
 * "noupdate" even when there is a newer one.
 */
export async function latestVersion(id: string): Promise<string | null> {
  const res = await net.fetch(service('updatecheck', { id }))
  return res.ok ? offeredVersion(await res.text()) : null
}

/** Download an extension's package. `onProgress` gets 0 to 1. */
export async function download(
  id: string,
  onProgress: (part: number) => void = () => {},
): Promise<Uint8Array> {
  const res = await net.fetch(service('redirect', { id, installsource: 'ondemand' }))
  // The service answers 204 for extensions that don't exist or don't support this version.
  if (!res.ok || res.status === 204 || !res.body)
    throw new Error('The Chrome Web Store has no version of this extension for boogle.')
  const size = Number(res.headers.get('content-length')) || 0
  const chunks: Uint8Array[] = []
  let got = 0
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    got += chunk.length
    if (got > MAX_DOWNLOAD) throw new Error('The extension is too large.')
    chunks.push(chunk)
    if (size) onProgress(Math.min(1, got / size))
  }
  return new Uint8Array(Buffer.concat(chunks))
}

/** Check the signatures and unpack, in a worker so that a big extension doesn't freeze the browser. */
export function unpack(crx: Uint8Array, id: string, dest: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const worker = createWorker({ workerData: { crx, id, dest } })
    worker.once('message', (error: string | null) =>
      error === null ? resolve() : reject(new Error(error)),
    )
    worker.once('error', reject)
    worker.once('exit', () => reject(new Error('The package could not be unpacked.')))
  })
}
