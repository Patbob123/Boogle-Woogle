import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { isWindows } from './platform'

const PATIENCE = 3000

/** When a process started, in milliseconds. Windows has no quick way to ask about another one. */
function windowsStart(pid: number): number | null {
  const own = pid === process.pid ? process.getCreationTime?.() : null
  if (own) return Math.round(own)
  try {
    const script = `([DateTimeOffset](Get-Process -Id ${pid}).StartTime).ToUnixTimeMilliseconds()`
    const args = ['-NoProfile', '-NonInteractive', '-Command', script]
    const out = execFileSync('powershell.exe', args, {
      encoding: 'utf8',
      timeout: 5000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    return Number(out) || null
  } catch {
    return null
  }
}

function exists(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/** Names one process for good: PIDs are used again, but not with the same start time in the same boot. */
function identity(pid: number): string | null {
  if (isWindows) {
    const started = exists(pid) ? windowsStart(pid) : null
    return started ? `${pid} ${started}` : null
  }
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

/** The two ways to ask Windows may round differently. */
function sameStart(now: string | null, before: string): boolean {
  const [a, b] = [now ?? '', before].map((s) => Number(s.split(' ')[1]))
  return !!a && !!b && Math.abs(a - b) < 1000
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
  const other = pid > 1 && pid !== process.pid
  // Asking Windows takes a while, so only once, and only if there is such a process at all.
  const same = isWindows && other && sameStart(identity(pid), previous)
  const alive = () => (isWindows ? same && exists(pid) : other && identity(pid) === previous)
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
