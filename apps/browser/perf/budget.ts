/**
 * Measures the built browser against its performance budgets and exits with 1 if one is exceeded.
 * It drives the app from outside over the DevTools protocol, so boogle has no measuring code of its own.
 */
import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { FiltersEngine } from '@ghostery/adblocker'

const BUDGET = { coldStart: 1000, newTab: 100, idleCpu: 1 }
const STARTS = 5
const NEW_TABS = 10
const SETTLE_MS = 5000
const IDLE_MS = 15_000
/** Above this much CPU use by other programs, in percent, the times can't be trusted. */
const BUSY = 15

const appDir = resolve(import.meta.dirname, '..')
// Outside Electron, the package's export is the path of its binary.
const electronPath = createRequire(import.meta.url)('electron') as string
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

const median = (values: number[]): number => {
  const s = [...values].sort((a, b) => a - b)
  const mid = s.length >> 1
  return s.length % 2 ? (s[mid] as number) : ((s[mid - 1] as number) + (s[mid] as number)) / 2
}

interface Target {
  id: string
  type: string
  url: string
  webSocketDebuggerUrl: string
}

/** Runs an expression in a page and returns its value. */
async function evaluate<T>(target: Target, expression: string): Promise<T> {
  const ws = new WebSocket(target.webSocketDebuggerUrl)
  try {
    return await new Promise<T>((done, fail) => {
      const timer = setTimeout(() => fail(new Error(`no answer from ${target.url}`)), 10_000)
      const end = (settle: () => void) => {
        clearTimeout(timer)
        settle()
      }
      ws.onerror = () => end(() => fail(new Error(`cannot connect to ${target.url}`)))
      ws.onopen = () =>
        ws.send(
          JSON.stringify({
            id: 1,
            method: 'Runtime.evaluate',
            params: { expression, awaitPromise: true, returnByValue: true, userGesture: true },
          }),
        )
      ws.onmessage = (m) => {
        const reply = JSON.parse(String(m.data))
        if (reply.id !== 1) return
        const error = reply.error?.message ?? reply.result?.exceptionDetails?.text
        if (error) end(() => fail(new Error(`${target.url}: ${error}`)))
        else end(() => done(reply.result.result.value as T))
      }
    })
  } finally {
    ws.close()
  }
}

/**
 * Chromium sometimes draws a page and never records its first paint (seen in up to half of the starts on a busy
 * machine; screenshots showed complete pages). There is no time to read then, so the measurement is repeated.
 */
class Unrecorded extends Error {}
const MAX_UNRECORDED = 15
let unrecorded = 0

/** Wall-clock time of a page's first contentful paint, waiting up to 4 s for it if it hasn't happened yet. */
const PAINTED_AT = `new Promise((done) => {
  setTimeout(() => done(null), 4000)
  new PerformanceObserver((list, o) => {
    const e = list.getEntriesByName('first-contentful-paint')[0]
    if (e) { o.disconnect(); done(performance.timeOrigin + e.startTime) }
  }).observe({ type: 'paint', buffered: true })
})`

const DRAWN = `new Promise((done) => {
  const loaded = performance.getEntriesByType('navigation')[0]?.loadEventEnd
  if (!loaded || loaded > ${BUDGET.coldStart} || performance.getEntriesByType('paint').length) return done(false)
  setTimeout(() => done(false), 1000)
  requestAnimationFrame(() => done(true))
})`

/** Runs a measurement again for as long as its paint goes unrecorded. */
async function recorded<T>(measure: () => Promise<T>): Promise<T> {
  for (;;) {
    try {
      return await measure()
    } catch (e) {
      if (!(e instanceof Unrecorded) || ++unrecorded > MAX_UNRECORDED) throw e
    }
  }
}

async function paintedAt(target: Target): Promise<number> {
  for (;;) {
    try {
      const at = await evaluate<number | null>(target, PAINTED_AT)
      if (at !== null) return at
      // Only a page that was loaded in time and still produces frames counts as unrecorded, not a slow or stuck one.
      const drawn = await evaluate<boolean>(target, DRAWN)
      if (drawn) throw new Unrecorded(target.url)
      throw new Error(`${target.url} was never painted`)
    } catch (e) {
      // Asked while the view still held its initial empty document: ask the page that replaced it.
      if (!/context was destroyed|navigated or closed/i.test(String(e))) throw e
    }
  }
}

/**
 * An invisible desktop of our own. On the real one, the mouse and other windows disturb the numbers: input costs CPU,
 * and a covered window doesn't paint at all. Returns the environment that puts an app on it.
 */
async function startDesktop(): Promise<NodeJS.ProcessEnv> {
  const socket = `boogle-perf-${process.pid}`
  const command = ['kwin_wayland', '--virtual', '--width', '1600', '--height', '1000']
  command.push('--socket', socket, '--no-lockscreen', '--no-global-shortcuts')
  // With its own bus, so it doesn't meet the KWin that runs the real desktop.
  const kwin = spawn('dbus-run-session', ['--', ...command], { stdio: 'ignore', detached: true })
  let failed = false
  kwin.once('error', () => {
    failed = true
  })
  kwin.once('exit', () => {
    failed = true
  })
  process.once('exit', () => {
    // The whole group: ending dbus-run-session alone leaves KWin running.
    if (!failed && kwin.pid) process.kill(-kwin.pid)
  })
  for (let i = 0; i < 100 && !failed; i++) {
    if (existsSync(join(process.env.XDG_RUNTIME_DIR ?? '', socket)))
      return { WAYLAND_DISPLAY: socket, DISPLAY: undefined, XDG_SESSION_TYPE: 'wayland' }
    await wait(50)
  }
  console.warn('No KWin to run in: using your desktop. Leave the mouse and the windows alone.')
  return {}
}

class Boogle {
  // Written out because Node runs this file directly and can't handle parameter properties.
  private readonly proc: ChildProcess
  private readonly port: string
  readonly startedAt: number

  private constructor(proc: ChildProcess, port: string, startedAt: number) {
    this.proc = proc
    this.port = port
    this.startedAt = startedAt
  }

  static async start(home: string): Promise<Boogle> {
    const env = {
      ...process.env,
      ...desktop,
      HOME: home,
      XDG_CONFIG_HOME: join(home, '.config'),
      XDG_CACHE_HOME: join(home, '.cache'),
      // Undefined is left out: measure the built app, not a dev server that happens to be running.
      ELECTRON_RENDERER_URL: undefined,
      ELECTRON_RUN_AS_NODE: undefined,
    }
    const startedAt = Date.now()
    const proc = spawn(electronPath, ['--remote-debugging-port=0', '.'], {
      cwd: appDir,
      env,
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    process.once('exit', () => proc.kill('SIGKILL'))
    const port = await new Promise<string>((done, fail) => {
      let log = ''
      const timer = setTimeout(() => {
        proc.kill('SIGKILL')
        fail(new Error(`boogle did not start:\n${log}`))
      }, 20_000)
      proc.once('error', fail)
      proc.once('exit', (code) => {
        clearTimeout(timer)
        fail(new Error(`boogle exited with ${code}:\n${log}`))
      })
      // Keeps reading after the port is found, so the pipe never fills up.
      proc.stderr?.on('data', (chunk) => {
        log = (log + chunk).slice(-4000)
        const found = /DevTools listening on ws:\/\/[^:]+:(\d+)/.exec(log)
        if (!found) return
        clearTimeout(timer)
        done(found[1] as string)
      })
    })
    return new Boogle(proc, port, startedAt)
  }

  get pid(): number {
    return this.proc.pid as number
  }

  async targets(): Promise<Target[]> {
    const res = await fetch(`http://127.0.0.1:${this.port}/json/list`)
    return (await res.json()) as Target[]
  }

  /** Waits for a page that matches. */
  async page(matches: (t: Target) => boolean): Promise<Target> {
    for (let i = 0; i < 1000; i++) {
      const found = (await this.targets()).find(matches)
      if (found) return found
      await wait(10)
    }
    throw new Error('the page never appeared')
  }

  chromeUi(): Promise<Target> {
    return this.page((t) => t.url.includes('renderer/index.html'))
  }

  newTabPage(except: Set<string> = new Set()): Promise<Target> {
    return this.page((t) => t.url.startsWith('boogle://newtab') && !except.has(t.id))
  }

  async stop(): Promise<void> {
    if (this.proc.exitCode !== null || this.proc.signalCode !== null) return
    const gone = new Promise<void>((r) => this.proc.once('exit', () => r()))
    this.proc.kill('SIGTERM')
    const timer = setTimeout(() => this.proc.kill('SIGKILL'), 5000)
    await gone
    clearTimeout(timer)
  }
}

/** A throwaway profile, with the real filter lists if there are any: loading them is part of starting. */
function makeHome(): string {
  const home = mkdtempSync(join(tmpdir(), 'boogle-perf-'))
  const dir = join(home, '.config', 'boogle')
  mkdirSync(dir, { recursive: true })
  const real = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'boogle/adblock-2.bin')
  // Either way the file is new, so boogle doesn't download lists while being measured.
  if (existsSync(real)) copyFileSync(real, join(dir, 'adblock-2.bin'))
  else {
    console.warn('No filter lists in your profile: measuring with an almost empty one.')
    writeFileSync(join(dir, 'adblock-2.bin'), FiltersEngine.parse('/ads.js$script').serialize())
  }
  return home
}

/** From starting the process until both the chrome UI and the new tab page have painted. */
async function coldStart(home: string): Promise<number> {
  const app = await Boogle.start(home)
  try {
    const painted = await Promise.all(
      [app.chromeUi(), app.newTabPage()].map(async (t) => paintedAt(await t)),
    )
    // Let the session be saved, as it would be in use.
    await wait(1000)
    return Math.max(...painted) - app.startedAt
  } finally {
    await app.stop()
  }
}

/** From clicking the new tab button until the new tab page has painted. */
async function newTab(app: Boogle): Promise<number> {
  const ui = await app.chromeUi()
  const before = new Set((await app.targets()).map((t) => t.id))
  const clicked = await evaluate<number>(
    ui,
    `(() => {
      const at = performance.timeOrigin + performance.now()
      document.querySelector('button[aria-label="New tab"]').click()
      return at
    })()`,
  )
  const painted = await paintedAt(await app.newTabPage(before))
  await wait(300)
  return painted - clicked
}

/** Clock ticks of CPU time a process has used (proc(5): fields 14 and 15). */
function cpuTicks(pid: number): number {
  const stat = readFileSync(`/proc/${pid}/stat`, 'utf8')
  // The name in parentheses may contain spaces; field 3 comes right after it.
  const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
  return Number(fields[11]) + Number(fields[12])
}

/** Main process CPU use, in percent of one core, with nothing going on. */
async function idleCpu(app: Boogle): Promise<number> {
  const ticksPerSecond = Number(execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8' }))
  await wait(SETTLE_MS)
  const ticks = cpuTicks(app.pid)
  const from = performance.now()
  await wait(IDLE_MS)
  const seconds = (performance.now() - from) / 1000
  return ((cpuTicks(app.pid) - ticks) / ticksPerSecond / seconds) * 100
}

/** How busy the whole machine is, in percent of all its cores. Only means something while boogle isn't running. */
async function machineLoad(): Promise<number> {
  const read = () => {
    const line = readFileSync('/proc/stat', 'utf8').split('\n', 1)[0] ?? ''
    // user, nice, system, idle, iowait, irq, softirq, steal
    const t = line.trim().split(/\s+/).slice(1, 9).map(Number)
    return { all: t.reduce((a, b) => a + b, 0), idle: (t[3] ?? 0) + (t[4] ?? 0) }
  }
  const a = read()
  await wait(500)
  const b = read()
  return 100 * (1 - (b.idle - a.idle) / (b.all - a.all))
}

function report(
  name: string,
  value: number,
  budget: number,
  unit: string,
  all?: number[],
): boolean {
  const ok = value < budget
  const digits = unit === '%' ? 2 : 0
  const runs = all ? `  (median of ${all.map((v) => v.toFixed(digits)).join(', ')})` : ''
  console.log(
    `${ok ? 'ok  ' : 'OVER'}  ${name.padEnd(17)} ${`${value.toFixed(digits)} ${unit}`.padStart(8)}  budget ${budget} ${unit}${runs}`,
  )
  return ok
}

// Exiting is what cleans up, so an interrupted run has to exit properly too.
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => process.exit(1))
const home = makeHome()
process.once('exit', () => rmSync(home, { recursive: true, force: true }))
const loadBefore = await machineLoad()
const desktop = await startDesktop()

// The first start creates the profile and warms the disk cache; it isn't counted.
await recorded(() => coldStart(home))
const starts: number[] = []
for (let i = 0; i < STARTS; i++) starts.push(await recorded(() => coldStart(home)))

const app = await Boogle.start(home)
const tabs: number[] = []
let cpu: number
try {
  await app.newTabPage()
  await wait(2000)
  for (let i = 0; i < NEW_TABS; i++) tabs.push(await recorded(() => newTab(app)))
  cpu = await idleCpu(app)
} finally {
  await app.stop()
}

const results = [
  report('cold start', median(starts), BUDGET.coldStart, 'ms', starts),
  report('new tab', median(tabs), BUDGET.newTab, 'ms', tabs),
  report('idle main process', cpu, BUDGET.idleCpu, '%'),
]
if (unrecorded) console.log(`Repeated ${unrecorded} times because Chromium recorded no paint.`)
const load = Math.max(loadBefore, await machineLoad())
if (load > BUSY)
  console.warn(
    `Other programs were using ${load.toFixed(0)}% of the CPU, so these times are higher than they should be. Run it again when the machine is quiet.`,
  )
process.exit(results.includes(false) ? 1 : 0)
