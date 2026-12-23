import { parentPort, workerData } from 'node:worker_threads'
import { openCrx, unpackZip } from './crx'

const { crx, id, dest } = workerData as { crx: Uint8Array; id: string; dest: string }
try {
  const { zip, key } = openCrx(Buffer.from(crx.buffer, crx.byteOffset, crx.byteLength), id)
  unpackZip(zip, dest, key)
  parentPort?.postMessage(null)
} catch (e) {
  parentPort?.postMessage(e instanceof Error ? e.message : 'The package could not be unpacked.')
}
