import { describe, expect, it } from 'vitest'
import { CHROME_HEIGHT, INSET, popupBounds } from '../layout'
import { openDb } from '../profile/db'
import { badgeColor, describeAccess, summarizeManifest } from './describe'
import { ExtensionStore } from './store'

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

  it('names the sites when access is limited', () => {
    expect(describeAccess([], ['https://a.test/*', 'https://*.b.test/x'])).toEqual([
      'Read and change your data on a.test, *.b.test',
    ])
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
  it('keeps a list by folder', () => {
    const s = new ExtensionStore(openDb(':memory:'))
    s.put({ path: '/b', name: 'beta', enabled: true })
    s.put({ path: '/a', name: 'Alpha', enabled: true })
    s.put({ path: '/b', name: 'beta', enabled: false })
    expect(s.all().map((r) => [r.name, r.enabled])).toEqual([
      ['Alpha', true],
      ['beta', false],
    ])
    s.remove('/a')
    expect(s.get('/a')).toBeUndefined()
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
