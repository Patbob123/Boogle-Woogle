import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { ZoomStore } from '../tabs/zoom'
import { BookmarkStore } from './bookmarks'
import { openDb } from './db'
import { FaviconStore } from './favicons'
import { HistoryStore } from './history'
import { importBrowser, importSources, parseBookmarks, parsePreferences } from './import-browser'
import { SettingsStore } from './settings'

const link = (name: string, url: string) => ({ type: 'url', name, url })
const folder = (name: string, ...children: object[]) => ({ type: 'folder', name, children })
const BOOKMARKS = {
  roots: {
    bookmark_bar: folder(
      'Bar',
      link('A', 'https://a.test/x'),
      folder('Work', link('', 'https://b.test/')),
      link('js', 'javascript:alert(1)'),
    ),
    other: folder('Other', link('C', 'https://c.test/')),
    synced: folder('Mobile'),
  },
}

describe('reading a Chromium profile', () => {
  it('keeps folders, and skips what is not a web page', () => {
    expect(parseBookmarks(BOOKMARKS)).toEqual([
      { title: 'A', url: 'https://a.test/x' },
      { title: 'Work', children: [{ title: '', url: 'https://b.test/' }] },
      { title: 'Other bookmarks', children: [{ title: 'C', url: 'https://c.test/' }] },
    ])
    for (const bad of [
      null,
      [],
      { roots: 3 },
      { roots: { bookmark_bar: { children: [1, null] } } },
    ])
      expect(parseBookmarks(bad)).toEqual([])
  })
  it('takes only settings that were really set', () => {
    expect(parsePreferences({}).settings).toEqual({})
    const engine = (url: string) =>
      parsePreferences({ default_search_provider_data: { template_url_data: { url } } }).settings
    expect(engine('{google:baseURL}search?q={searchTerms}')).toEqual({ searchEngine: 'google' })
    expect(engine('https://search.brave.com/search?q=')).toEqual({ searchEngine: 'brave' })
    expect(engine('https://evil.test/?https://www.bing.com/')).toEqual({})
    expect(parsePreferences({ session: { restore_on_startup: 5 } }).settings).toEqual({
      restoreSession: false,
    })
  })
})

describe('importing', () => {
  const root = mkdtempSync(join(tmpdir(), 'boogle-import-'))
  const dir = join(root, 'BraveSoftware/Brave-Browser')
  const at = Date.UTC(2026, 11, 1)
  const chromeTime = BigInt(at + 11_644_473_600_000) * 1000n
  let brave: DatabaseSync

  beforeAll(() => {
    const p = join(dir, 'Default')
    mkdirSync(join(p, 'Extensions', 'a'.repeat(32), '1.0_0'), { recursive: true })
    const json = (name: string, v: unknown) => writeFileSync(join(dir, name), JSON.stringify(v))
    json('Local State', { profile: { info_cache: { Default: { name: 'Me' }, '../x': {} } } })
    json('Default/Bookmarks', BOOKMARKS)
    json('Default/Preferences', {
      bookmark_bar: { show_on_all_tabs: false },
      partition: { per_host_zoom_levels: { x: { 'a.test': { zoom_level: 1.5 } } } },
    })
    brave = new DatabaseSync(join(p, 'History'))
    brave.exec(`CREATE TABLE urls (id INTEGER PRIMARY KEY, url, title, hidden);
      CREATE TABLE visits (id INTEGER PRIMARY KEY, url, visit_time, transition);
      INSERT INTO urls VALUES (1, 'https://a.test/x', 'A', 0), (2, 'brave://settings', 'S', 0), (3, 'https://ad.test/', 'Ad', 0);
      INSERT INTO visits VALUES (1, 1, ${chromeTime}, 805306368), (2, 2, ${chromeTime}, 1), (3, 3, ${chromeTime}, 3)`)
    // A running browser keeps this lock.
    brave.exec('PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE')
    const icons = new DatabaseSync(join(p, 'Favicons'))
    icons.exec(`CREATE TABLE icon_mapping (page_url, icon_id); CREATE TABLE favicon_bitmaps (icon_id, image_data, width);
      INSERT INTO icon_mapping VALUES ('https://a.test/other', 1), ('https://a.testing/', 2);
      INSERT INTO favicon_bitmaps VALUES (1, x'0102', 32), (2, x'09', 32)`)
    icons.close()
  })
  afterAll(() => {
    brave.close()
    rmSync(root, { recursive: true, force: true })
  })

  it('finds browsers where Windows keeps them', async () => {
    const local = join(root, 'Local')
    const chrome = join(local, 'Google', 'Chrome', 'User Data')
    mkdirSync(chrome, { recursive: true })
    const state = { profile: { info_cache: { Default: { name: 'Me' } } } }
    writeFileSync(join(chrome, 'Local State'), JSON.stringify(state))
    expect(await importSources(root, root, local)).toEqual([
      { id: join(chrome, 'Default'), label: 'Google Chrome', path: join(chrome, 'Default') },
    ])
  })

  it('brings everything over while the browser runs, and nothing twice', async () => {
    const sources = await importSources(root, root)
    expect(sources.map((s) => s.label)).toEqual(['Brave'])
    const source = sources[0] as (typeof sources)[0]
    const db = openDb(':memory:')
    const profile = {
      bookmarks: new BookmarkStore(db),
      history: new HistoryStore(db),
      favicons: new FaviconStore(db),
      settings: new SettingsStore(db),
      zoom: new ZoomStore(db),
    }
    const scratch = join(root, 'scratch')
    mkdirSync(scratch)
    const run = () =>
      importBrowser(source, profile, {
        bookmarks: true,
        history: true,
        settings: true,
        scratch,
        hasExtension: () => false,
        extensionName: async () => 'Ext',
      })
    profile.bookmarks.add('Mine', 'https://mine.test/')
    expect(await run()).toMatchObject({
      bookmarks: 3,
      visits: 1,
      failed: [],
      extensions: [{ id: 'a'.repeat(32), name: 'Ext' }],
    })
    expect(profile.bookmarks.children(null).map((b) => b.title)).toEqual([
      'Mine',
      'A',
      'Work',
      'Other bookmarks',
    ])
    expect(profile.history.search()).toMatchObject([
      { url: 'https://a.test/x', title: 'A', visitedAt: at },
    ])
    expect(profile.favicons.get('https://a.test/x')).toBe('data:image/png;base64,AQI=')
    expect(profile.settings.get().showBookmarksBar).toBe(false)
    expect(profile.zoom.get('a.test')).toBe(1.5)
    expect(await run()).toMatchObject({ bookmarks: 0, visits: 0 })
    expect(profile.bookmarks.all()).toHaveLength(6)
    // No copies of the history are left lying around.
    expect(readdirSync(scratch)).toEqual([])
  })
})
