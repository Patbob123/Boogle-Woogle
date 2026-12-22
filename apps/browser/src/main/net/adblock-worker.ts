import { parentPort, workerData } from 'node:worker_threads'
import { FiltersEngine } from '@ghostery/adblocker'

const { lists, resources } = workerData as { lists: string[]; resources: string }
const engine = FiltersEngine.parse(lists.join('\n'))
engine.updateResources(resources, String(resources.length))
parentPort?.postMessage(engine.serialize())
