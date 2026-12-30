import { settingPatch } from '@boogle/protocol'
import { describe, expect, it } from 'vitest'
import { openDb } from './db'
import { HistoryStore } from './history'
import { SettingsStore } from './settings'

describe('history', () => {
  const day = 86_400_000
  let now = 400 * day
  const make = () => new HistoryStore(openDb(':memory:'), () => now)

  it('groups visits by URL, newest first', () => {
    const h = make()
    now = 400 * day
    h.add('https://a.test/', 'A')
    now += 1000
    h.add('https://b.test/', 'B')
    now += 1000
    h.add('https://a.test/', 'A again')
    expect(h.search().map((r) => [r.url, r.title, r.visits])).toEqual([
      ['https://a.test/', 'A again', 2],
      ['https://b.test/', 'B', 1],
    ])
  })

  it('matches every word and treats LIKE wildcards literally', () => {
    const h = make()
    h.add('https://wiki.test/arch', 'Arch Linux')
    h.add('https://wiki.test/deb', 'Debian 100% guide')
    expect(h.search('wiki arch')).toHaveLength(1)
    expect(h.search('100%')).toHaveLength(1)
    expect(h.search('%')).toHaveLength(1)
  })

  it('ranks by frecency', () => {
    const h = make()
    now = 100 * day
    for (let i = 0; i < 5; i++) h.add('https://old.test/')
    now = 400 * day
    h.add('https://new.test/')
    expect(h.frequent()[0]?.url).toBe('https://new.test/')
  })

  it('deletes by URL and by time', () => {
    const h = make()
    now = 100 * day
    h.add('https://old.test/')
    now = 400 * day
    h.add('https://new.test/')
    h.clearSince(300 * day)
    expect(h.search().map((r) => r.url)).toEqual(['https://old.test/'])
    h.delete('https://old.test/')
    expect(h.search()).toEqual([])
  })
})

describe('settings', () => {
  it('has defaults and persists changes', () => {
    const db = openDb(':memory:')
    const s = new SettingsStore(db)
    expect(s.get().searchEngine).toBe('duckduckgo')
    s.update({ searchEngine: 'brave' })
    expect(new SettingsStore(db).get().searchEngine).toBe('brave')
  })

  it('only takes the sleep times on offer', () => {
    expect(settingPatch('sleepAfter', '30')).toEqual({ sleepAfter: 30 })
    expect(settingPatch('sleepAfter', '0')).toEqual({ sleepAfter: 0 })
    expect(settingPatch('sleepAfter', '7')).toBeNull()
    expect(settingPatch('sleepAfter', undefined)).toBeNull()
  })

  it('reads switches and choices from a form', () => {
    expect(settingPatch('blockAds', 'on')).toEqual({ blockAds: true })
    expect(settingPatch('blockAds', undefined)).toEqual({ blockAds: false })
    expect(settingPatch('theme', 'light')).toEqual({ theme: 'light' })
    expect(settingPatch('theme', 'pink')).toBeNull()
    expect(settingPatch('searchEngine', undefined)).toBeNull()
  })

  it('falls back per key when a stored value is invalid', () => {
    const db = openDb(':memory:')
    new SettingsStore(db).update({ restoreSession: false })
    db.prepare("UPDATE settings SET value = '\"altavista\"' WHERE key = 'searchEngine'").run()
    const s = new SettingsStore(db).get()
    expect(s.searchEngine).toBe('duckduckgo')
    expect(s.restoreSession).toBe(false)
  })
})
