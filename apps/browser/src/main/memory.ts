import { readFile } from 'node:fs/promises'
import { app } from 'electron'

const PAGE = 4096

/** Resident minus shared pages, from the text of /proc/<pid>/statm. */
export function ownBytes(statm: string): number | null {
  const [, resident, shared] = statm.trim().split(' ').map(Number)
  if (resident === undefined || shared === undefined) return null
  return Number.isFinite(resident - shared) ? Math.max(0, resident - shared) * PAGE : null
}

/**
 * Memory of every process of boogle, in bytes. All of them share Chromium's own code, so on Linux only
 * what a process has to itself is counted; elsewhere it is what the system reports for each.
 */
export async function processMemory(): Promise<Map<number, number>> {
  const all = app.getAppMetrics().map(async ({ pid, memory }) => {
    const own = await readFile(`/proc/${pid}/statm`, 'utf8').then(ownBytes, () => null)
    return [pid, own ?? memory.workingSetSize * 1024] as const
  })
  return new Map(await Promise.all(all))
}
