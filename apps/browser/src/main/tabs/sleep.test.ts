import { describe, expect, it } from 'vitest'
import { type Drowsy, maySleep } from './sleep'

const MIN = 60_000
const idle: Drowsy = {
  active: false,
  pinned: false,
  settled: true,
  playing: false,
  capturing: false,
  notifies: false,
  devtools: false,
  shownAt: 0,
}

describe('maySleep', () => {
  it('waits for the chosen time, and 0 means never', () => {
    expect(maySleep(idle, 30, 29 * MIN)).toBe(false)
    expect(maySleep(idle, 30, 30 * MIN)).toBe(true)
    expect(maySleep(idle, 0, 9999 * MIN)).toBe(false)
  })

  it('leaves tabs that are in use alone', () => {
    for (const k of ['active', 'pinned', 'playing', 'capturing', 'notifies', 'devtools'] as const)
      expect(maySleep({ ...idle, [k]: true }, 30, 99 * MIN)).toBe(false)
    expect(maySleep({ ...idle, settled: false }, 30, 99 * MIN)).toBe(false)
  })
})
