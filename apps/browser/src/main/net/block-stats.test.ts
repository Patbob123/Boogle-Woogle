import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDb } from '../profile/db'
import { BlockStats } from './block-stats'

describe('BlockStats', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('counts per day, week and in total', () => {
    let now = new Date(2026, 11, 10, 23, 0).getTime()
    const s = new BlockStats(openDb(':memory:'), () => now)
    expect(s.counts()).toEqual({ today: 0, week: 0, total: 0 })
    s.add()
    s.add()
    expect(s.counts()).toEqual({ today: 2, week: 2, total: 2 })
    now = new Date(2026, 11, 16, 1, 0).getTime()
    s.add()
    expect(s.counts()).toEqual({ today: 1, week: 3, total: 3 })
    now = new Date(2026, 11, 17, 1, 0).getTime()
    expect(s.counts()).toEqual({ today: 0, week: 1, total: 3 })
  })

  it('saves by itself after a moment', () => {
    const db = openDb(':memory:')
    const s = new BlockStats(db)
    s.add()
    vi.advanceTimersByTime(5000)
    expect(new BlockStats(db).counts().total).toBe(1)
  })
})
