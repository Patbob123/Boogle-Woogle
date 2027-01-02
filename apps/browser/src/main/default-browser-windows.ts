import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { shell } from 'electron'
import type { DefaultBrowserState } from './default-browser'

/** What the installer registers boogle as; see packaging/installer.nsh. */
const NAME = 'Boogle Woogle'
const PROG_ID = 'BoogleURL'
const REGISTERED = String.raw`HKCU\Software\RegisteredApplications`
const CHOICE = String.raw`HKCU\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice`

/** Text of a registry value as `reg query` prints it; rejects when there is none. */
type Query = (key: string, value: string) => Promise<string>

const execFileAsync = promisify(execFile)
const query: Query = async (key, value) =>
  (await execFileAsync('reg', ['query', key, '/v', value], { timeout: 5000, windowsHide: true }))
    .stdout

export async function windowsDefaultBrowser(ask: Query = query): Promise<DefaultBrowserState> {
  try {
    await ask(REGISTERED, NAME)
  } catch {
    return 'unavailable'
  }
  const choice = await ask(CHOICE, 'ProgId').catch(() => '')
  return choice.trim().split(/\s+/).at(-1) === PROG_ID ? 'yes' : 'no'
}

/** Windows lets nobody but the user choose, so this opens the place to do it. */
export const openDefaultApps = (): Promise<void> =>
  shell.openExternal(`ms-settings:defaultapps?registeredAppUser=${encodeURIComponent(NAME)}`)
