import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const DESKTOP_FILE = 'boogle.desktop'

/** `unavailable`: the desktop doesn't know boogle, because it isn't installed. */
export type DefaultBrowserState = 'yes' | 'no' | 'unavailable'

type Env = Record<string, string | undefined>
/** Runs a program and gives back what it printed; rejects when it fails. */
type Exec = (program: string, args: string[]) => Promise<string>

const execFileAsync = promisify(execFile)
const exec: Exec = async (program, args) =>
  (await execFileAsync(program, args, { timeout: 5000 })).stdout.trim()

/** Is boogle's `.desktop` file somewhere the desktop looks for it? */
function installed(env: Env): boolean {
  // The one inside an AppImage goes away when boogle quits, so it can't be anyone's default.
  if (env.APPIMAGE) return false
  const home = env.XDG_DATA_HOME || join(env.HOME || homedir(), '.local', 'share')
  const dirs = (env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':').filter(Boolean)
  return [home, ...dirs].some((d) => existsSync(join(d, 'applications', DESKTOP_FILE)))
}

const isKde = (env: Env) => (env.XDG_CURRENT_DESKTOP ?? '').split(':').includes('KDE')

export async function defaultBrowser(
  env: Env = process.env,
  run: Exec = exec,
): Promise<DefaultBrowserState> {
  if (!installed(env)) return 'unavailable'
  try {
    // KDE has a setting of its own that wins over the https handler.
    const is = isKde(env)
      ? (await run('xdg-settings', ['get', 'default-web-browser'])) === DESKTOP_FILE
      : (await run('xdg-settings', [
          'check',
          'default-url-scheme-handler',
          'https',
          DESKTOP_FILE,
        ])) === 'yes'
    return is ? 'yes' : 'no'
  } catch {
    return 'no'
  }
}

/** Make boogle open links from other programs. */
export async function makeDefaultBrowser(env: Env = process.env, run: Exec = exec): Promise<void> {
  if (!installed(env)) return
  // xdg-settings also hands over HTML files, which boogle doesn't open. Those stay where they were.
  const html = await run('xdg-mime', ['query', 'default', 'text/html']).catch(() => '')
  await run('xdg-settings', ['set', 'default-web-browser', DESKTOP_FILE])
  if (html && html !== DESKTOP_FILE) await run('xdg-mime', ['default', html, 'text/html'])
}
