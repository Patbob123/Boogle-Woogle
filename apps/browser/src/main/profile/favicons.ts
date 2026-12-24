import type { Db } from './db'

/** Enough for any sensible icon; the chrome UI gets them all with every update of the tabs. */
const MAX_BYTES = 100_000
const TIMEOUT = 10_000
const KEEP = 90 * 86_400_000

const hostOf = (url: string): string | null => {
  const u = URL.parse(url)
  return u && /^https?:$/.test(u.protocol) ? u.host : null
}

/** Each site's icon, so tabs that aren't loaded have one too. Stored as data: URLs, by host. */
export class FaviconStore {
  constructor(private readonly db: Db) {
    db.prepare('DELETE FROM favicons WHERE saved_at < ?').run(Date.now() - KEEP)
  }

  get(url: string): string | null {
    const host = hostOf(url)
    if (!host) return null
    const row = this.db.prepare('SELECT icon FROM favicons WHERE host = ?').get(host)
    return (row as { icon: string } | undefined)?.icon ?? null
  }

  set(url: string, icon: string): void {
    const host = hostOf(url)
    if (!host) return
    this.db
      .prepare('INSERT OR REPLACE INTO favicons (host, icon, saved_at) VALUES (?, ?, ?)')
      .run(host, icon, Date.now())
  }

  /** Icons tell which sites were visited, so they go when the history does. */
  forget(url: string): void {
    this.db.prepare('DELETE FROM favicons WHERE host = ?').run(hostOf(url))
  }

  clearSince(since: number): void {
    this.db.prepare('DELETE FROM favicons WHERE saved_at >= ?').run(since)
  }
}

/** The image's type by its first bytes, because servers often get the header wrong; null if it isn't one. */
export function imageType(bytes: Buffer): string | null {
  const starts = (...b: number[]) => b.every((x, i) => bytes[i] === x)
  if (starts(0x89, 0x50, 0x4e, 0x47)) return 'image/png'
  if (starts(0, 0, 1, 0)) return 'image/x-icon'
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg'
  if (starts(0x47, 0x49, 0x46, 0x38)) return 'image/gif'
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP')
    return 'image/webp'
  const text = bytes.toString('utf8', 0, 1000)
  return /^\s*</.test(text) && /<svg[\s>]/.test(bytes.toString('utf8')) ? 'image/svg+xml' : null
}

/**
 * Downloads an icon as a data: URL. The chrome UI can't load them itself: sites may forbid embedding
 * their icons elsewhere, and a private tab's icon must not be fetched outside its own session.
 */
export async function fetchIcon(
  url: string,
  fetch: (url: string, init: RequestInit) => Promise<Response>,
): Promise<string | null> {
  if (/^data:image\//i.test(url)) return url.length <= MAX_BYTES * 1.4 ? url : null
  if (!hostOf(url)) return null
  try {
    const res = await fetch(url, { credentials: 'omit', signal: AbortSignal.timeout(TIMEOUT) })
    if (!res.ok || !res.body) return null
    const chunks: Uint8Array[] = []
    let size = 0
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      size += chunk.length
      // Leaving the loop cancels the download.
      if (size > MAX_BYTES) return null
      chunks.push(chunk)
    }
    const bytes = Buffer.concat(chunks)
    const type = imageType(bytes)
    return type && `data:${type};base64,${bytes.toString('base64')}`
  } catch {
    return null
  }
}
