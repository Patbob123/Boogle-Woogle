import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { clearLeftover } from './leftover'
import { isWindows } from './platform'

/** A program that does nothing for a while, on any system. */
const idle = () => spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'])

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'boogle-leftover-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const note = () => readFileSync(join(dir, 'running'), 'utf8')

/** The note another process would have left. */
function noteOf(pid: number): string {
  clearLeftover(dir)
  if (isWindows) {
    const script = `([DateTimeOffset](Get-Process -Id ${pid}).StartTime).ToUnixTimeMilliseconds()`
    return `${pid} ${execFileSync('powershell.exe', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).trim()}`
  }
  const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
  const started = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19]
  return `${pid} ${started} ${note().split(' ')[2]}`
}

describe('clearLeftover', () => {
  it('notes this process', () => {
    clearLeftover(dir)
    expect(note()).toMatch(new RegExp(`^${process.pid} \\d+${isWindows ? '' : ' [0-9a-f-]{36}'}$`))
  })

  it('ends a process that hangs', async () => {
    const other = idle()
    await once(other, 'spawn')
    const gone = once(other, 'exit')
    writeFileSync(join(dir, 'running'), noteOf(other.pid as number))
    clearLeftover(dir, 100)
    const [code, signal] = await gone
    // Windows has no signals: an ended process just has an exit code.
    if (isWindows) expect(code).toBe(1)
    else expect(signal).toBe('SIGKILL')
  })

  it('leaves another process alone that got the same PID', async () => {
    const other = idle()
    await once(other, 'spawn')
    const [pid, started, boot] = noteOf(other.pid as number).split(' ')
    writeFileSync(
      join(dir, 'running'),
      isWindows ? `${pid} ${Number(started) - 5000}` : `${pid} ${Number(started) - 1} ${boot}`,
    )
    clearLeftover(dir, 100)
    expect(other.exitCode ?? other.signalCode).toBeNull()
    expect(() => process.kill(other.pid as number, 0)).not.toThrow()
    other.kill()
  })
})
