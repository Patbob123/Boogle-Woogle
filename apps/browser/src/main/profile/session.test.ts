import { describe, expect, it } from 'vitest'
import { openDb } from './db'
import { type SavedWindow, SessionStore } from './session'

const win = (url: string): SavedWindow => ({
  tabs: [{ url, title: 'x', pinned: false, group: null }],
  active: 0,
  groups: [],
  splits: [],
})

describe('SessionStore', () => {
  it('loads sessions saved before there were groups and splits', () => {
    const db = openDb(':memory:')
    const old = [{ tabs: [{ url: 'https://a.test/', title: 'x', pinned: false }], active: 0 }]
    db.prepare('INSERT INTO session (id, value) VALUES (1, ?)').run(JSON.stringify(old))
    expect(new SessionStore(db, () => []).load()).toEqual([win('https://a.test/')])
  })
  it('round-trips and stops saving once frozen', () => {
    const db = openDb(':memory:')
    let state = [win('https://a.test/')]
    const s = new SessionStore(db, () => state)
    s.freeze()
    state = []
    s.touch()
    s.freeze()
    expect(new SessionStore(db, () => []).load()).toEqual([win('https://a.test/')])
  })

  it('refuses saved URLs a tab may not load', () => {
    const db = openDb(':memory:')
    new SessionStore(db, () => [win('file:///etc/passwd')]).freeze()
    expect(new SessionStore(db, () => []).load()).toEqual([])
  })
})
