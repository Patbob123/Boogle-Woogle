import type { TabInfo } from '@boogle/protocol'
import { describe, expect, it, vi } from 'vitest'
import { BookmarkStore } from './profile/bookmarks'
import { openDb } from './profile/db'
import { HistoryStore } from './profile/history'
import { engineSuggestions, localSuggestions, mayQueryEngine } from './suggest'

const tab = (id: number, url: string, title: string): TabInfo => ({
  id,
  url,
  title,
  favicon: null,
  reader: 'no',
  loading: false,
  audible: false,
  muted: false,
  pinned: false,
  zoom: 100,
  blocked: 0,
  asleep: false,
  partner: null,
  group: null,
})

describe('localSuggestions', () => {
  it('puts tabs, then bookmarks, then history, without duplicates', () => {
    const db = openDb(':memory:')
    const profile = { history: new HistoryStore(db), bookmarks: new BookmarkStore(db) }
    profile.history.add('https://arch.test/', 'Arch')
    profile.history.add('https://arch.test/wiki', 'Arch wiki')
    profile.history.add('https://arch.test/aur', 'Arch AUR')
    profile.bookmarks.add('Arch wiki', 'https://arch.test/wiki')
    const out = localSuggestions('arch', [tab(2, 'https://arch.test/', 'Arch')], 1, profile)
    expect(out.map((s) => s.kind)).toEqual(['tab', 'bookmark', 'history'])
    expect(new Set(out.map((s) => s.url)).size).toBe(3)
  })
})

describe('search engine suggestions', () => {
  it.each([
    'https://intranet/x',
    'router.lan',
    'localhost',
    'localhost:3000',
    'me@host',
    'host/path?token=abc',
    'file:///etc',
  ])('never sends %s', async (text) => {
    const fetcher = vi.fn()
    expect(mayQueryEngine(text)).toBe(false)
    expect(await engineSuggestions(text, 'duckduckgo', fetcher)).toEqual([])
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('reads the OpenSearch response shape, without cookies', async () => {
    const fetcher = vi.fn(async () =>
      Response.json(['kde', ['kde plasma', 'kde connect', 'kde plasma']]),
    )
    const out = await engineSuggestions('kde', 'duckduckgo', fetcher)
    expect(out.map((s) => s.title)).toEqual(['kde plasma', 'kde connect'])
    expect(fetcher).toHaveBeenCalledWith(
      expect.stringContaining('q=kde'),
      expect.objectContaining({ credentials: 'omit' }),
    )
  })

  it('returns nothing when the engine fails', async () => {
    const fetcher = vi.fn(async () => {
      throw new Error('offline')
    })
    expect(await engineSuggestions('kde', 'google', fetcher)).toEqual([])
  })
})
