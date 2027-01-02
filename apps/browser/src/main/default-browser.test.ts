import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defaultBrowser, makeDefaultBrowser } from './default-browser'
import { isWindows } from './platform'

let dir: string
let env: Record<string, string>
let calls: string[]
const answers = (table: Record<string, string>) => async (program: string, args: string[]) => {
  const line = [program, ...args].join(' ')
  calls.push(line)
  const answer = table[line]
  if (answer === undefined) throw new Error(`failed: ${line}`)
  return answer
}

beforeEach(() => {
  calls = []
  dir = mkdtempSync(join(tmpdir(), 'boogle-default-'))
  mkdirSync(join(dir, 'applications'))
  writeFileSync(join(dir, 'applications', 'boogle.desktop'), '')
  env = { XDG_DATA_HOME: join(dir, 'none'), XDG_DATA_DIRS: dir, XDG_CURRENT_DESKTOP: 'KDE' }
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const GET = 'xdg-settings get default-web-browser'
const SET = 'xdg-settings set default-web-browser boogle.desktop'
const HTML = 'xdg-mime query default text/html'

// Windows has its own way; see default-browser-windows.ts.
describe.skipIf(isWindows)('default browser', () => {
  it('is unavailable without an installed desktop file, or in an AppImage', async () => {
    const run = answers({ [GET]: 'boogle.desktop' })
    expect(await defaultBrowser({ ...env, XDG_DATA_DIRS: join(dir, 'none') }, run)).toBe(
      'unavailable',
    )
    expect(await defaultBrowser({ ...env, APPIMAGE: '/x.AppImage' }, run)).toBe('unavailable')
    await makeDefaultBrowser({ ...env, APPIMAGE: '/x.AppImage' }, run)
    expect(calls).toEqual([])
  })
  it('asks KDE for its browser setting, others for the https handler', async () => {
    expect(await defaultBrowser(env, answers({ [GET]: 'boogle.desktop' }))).toBe('yes')
    expect(await defaultBrowser(env, answers({ [GET]: 'other.desktop' }))).toBe('no')
    const check = 'xdg-settings check default-url-scheme-handler https boogle.desktop'
    const gnome = { ...env, XDG_CURRENT_DESKTOP: 'GNOME' }
    expect(await defaultBrowser(gnome, answers({ [check]: 'yes' }))).toBe('yes')
  })
  it('says no when the system cannot answer', async () => {
    expect(await defaultBrowser(env, answers({}))).toBe('no')
  })
  it('leaves HTML files with the program that had them', async () => {
    const back = 'xdg-mime default other.desktop text/html'
    await makeDefaultBrowser(env, answers({ [HTML]: 'other.desktop', [SET]: '', [back]: '' }))
    expect(calls).toEqual([HTML, SET, back])
  })
})
