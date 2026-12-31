import { adsAndTrackingLists, fetchLists, fetchResources } from '@ghostery/adblocker'
import { net } from 'electron'
import { EXTRA_RULES } from './adblock-extra'
import createWorker from './adblock-worker?nodeWorker'

/** An error page must never be mistaken for a filter list. */
async function get(url: string) {
  const res = await net.fetch(url)
  if (!res.ok) throw new Error(`${url} answered ${res.status}`)
  return res
}

/** Download the lists, then compile them in a worker so the browser doesn't stutter. */
export async function buildEngine(): Promise<Uint8Array> {
  const [lists, resources] = await Promise.all([
    fetchLists(get, adsAndTrackingLists),
    fetchResources(get),
  ])
  return new Promise((resolve, reject) => {
    const worker = createWorker({ workerData: { lists: [...lists, ...EXTRA_RULES], resources } })
    worker.once('message', (bytes: Uint8Array) => resolve(bytes))
    worker.once('error', reject)
    worker.once('exit', () => reject(new Error('the list compiler stopped early')))
  })
}
