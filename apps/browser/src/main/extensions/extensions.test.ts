import { describe, expect, it } from 'vitest'
import { CHROME_HEIGHT, INSET, popupBounds } from '../layout'
import { openDb } from '../profile/db'
import { badgeColor, describeAccess, summarizeManifest, translatedName } from './describe'
import { type ExtensionRow, ExtensionStore } from './store'

describe('summarizeManifest', () => {
  it('says what an extension can do', () => {
    const m = summarizeManifest(
      JSON.stringify({
        manifest_version: 3,
        name: 'X',
        version: '1',
        permissions: ['tabs', 'storage'],
        content_scripts: [{ matches: ['*://*/*'] }],
      }),
    )
    expect(m?.access).toEqual([
      'Read and change everything on every site you visit',
      'See the addresses and titles of your tabs',
    ])
  })

  it('refuses what is not a manifest', () => {
    for (const bad of ['', 'null', '[]', '{}', '{"name":"x","version":"1","manifest_version":1}'])
      expect(summarizeManifest(bad)).toBeNull()
  })

  it('refuses themes and Chrome apps', () => {
    const base = { manifest_version: 3, name: 'X', version: '1' }
    for (const kind of [{ theme: {} }, { app: {} }])
      expect(summarizeManifest(JSON.stringify({ ...base, ...kind }))).toBeNull()
  })

  it('lists permissions it has no words for, but not the harmless ones', () => {
    expect(describeAccess(['storage', 'vpnProvider'], [])).toEqual(['Use “vpnProvider”'])
  })

  it('names the sites when access is limited', () => {
    expect(describeAccess([], ['https://a.test/*', 'https://*.b.test/x'])).toEqual([
      'Read and change your data on a.test, *.b.test',
    ])
  })
})

describe('translatedName', () => {
  it('points at the message file, only inside _locales', () => {
    const of = (name: string, default_locale?: string) =>
      translatedName(JSON.stringify({ name, default_locale }))
    expect(of('__MSG_extName__', 'en')).toEqual({
      key: 'extname',
      file: '_locales/en/messages.json',
    })
    expect(of('Plain', 'en')).toBeNull()
    expect(of('__MSG_extName__', '../..')).toBeNull()
  })
})

describe('badgeColor', () => {
  it('accepts only colours', () => {
    expect(badgeColor('#ff0000')).toBe('#ff0000')
    expect(badgeColor([1, 2, 3, 255])).toBe('rgb(1 2 3)')
    for (const bad of ['url(x)', 'red;x', [1, 2], [1, 2, 999], null])
      expect(badgeColor(bad)).toBeNull()
  })
})

describe('ExtensionStore', () => {
  const row = (path: string, name: string, more: Partial<ExtensionRow> = {}): ExtensionRow => ({
    path,
    name,
    enabled: true,
    storeId: null,
    nextPath: null,
    ...more,
  })

  it('keeps a list by folder', () => {
    const s = new ExtensionStore(openDb(':memory:'))
    s.put(row('/b', 'beta'))
    s.put(row('/a', 'Alpha'))
    s.put(row('/b', 'beta', { enabled: false }))
    expect(s.all().map((r) => [r.name, r.enabled])).toEqual([
      ['Alpha', true],
      ['beta', false],
    ])
    s.remove('/a')
    expect(s.get('/a')).toBeUndefined()
  })

  it('puts a downloaded update in place', () => {
    const s = new ExtensionStore(openDb(':memory:'))
    s.put(row('/old', 'X', { storeId: 'abc', nextPath: '/new', enabled: false }))
    const placed = s.promote(s.get('/old') as ExtensionRow)
    expect(placed).toEqual(row('/new', 'X', { storeId: 'abc', enabled: false }))
    expect(s.all()).toEqual([placed])
    expect(s.fromStore('abc')?.path).toBe('/new')
  })
})

describe('popupBounds', () => {
  const win = { width: 1000, height: 700 }
  it('hangs under its button, right edges aligned', () => {
    expect(popupBounds(win, { width: 300, height: 200 }, 900)).toEqual({
      x: 600,
      y: CHROME_HEIGHT,
      width: 300,
      height: 200,
    })
  })
  it('never leaves the window', () => {
    const b = popupBounds({ width: 480, height: 320 }, { width: 5000, height: 5000 }, 9999)
    expect(b.x).toBe(INSET)
    expect(b.x + b.width).toBeLessThanOrEqual(480 - INSET)
    expect(b.y + b.height).toBeLessThanOrEqual(320 - INSET)
  })
})
