import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const PATIENCE = 3000

/** Names one process for good: PIDs are used again, but not with the same start time in the same boot. */
function identity(pid: number): string | null {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
    // The name in parentheses may contain spaces; field 3 comes right after it.
    const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
    if (fields[0] === 'Z') return null
    return `${pid} ${fields[19]} ${readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim()}`
  } catch {
    return null
  }
}

/**
 * Electron sometimes hangs at the very end of quitting, after giving up the single instance lock but not the
 * locks on the profile's databases. Pages then have no localStorage, IndexedDB or service workers: Discord stays
 * blank and YouTube has no icons. So wait for the boogle before this one to be gone, and end it if it hangs.
 *
 * Call this with the single instance lock held, before anything opens the profile.
 */
export function clearLeftover(profileDir: string, patience = PATIENCE): void {
  const file = join(profileDir, 'running')
  let previous = ''
  try {
    previous = readFileSync(file, 'utf8')
  } catch {
    // The first start, or the first with this file.
  }
  const pid = Number.parseInt(previous, 10)
  const alive = () => pid > 1 && pid !== process.pid && identity(pid) === previous
  const pause = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25)
  const until = Date.now() + patience
  while (alive() && Date.now() < until) pause()
  if (alive()) {
    console.warn('The previous boogle hung while quitting: ending it.')
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // It went away by itself after all.
    }
    // The kernel lets go of its locks as it dies.
    while (alive() && Date.now() < until + 1000) pause()
  }
  const me = identity(process.pid)
  if (!me) return
  try {
    mkdirSync(profileDir, { recursive: true })
    writeFileSync(file, me)
  } catch (e) {
    console.warn('Could not note that boogle is running:', e instanceof Error ? e.message : e)
  }
}
