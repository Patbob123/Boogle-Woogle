import { describe, expect, it } from 'vitest'
import { FindAction, HistoryGo, NavAction, NavigateRequest, TabAction, TabsState } from './ipc'

describe('ipc schemas', () => {
  it('accepts a navigate request', () => {
    expect(NavigateRequest.safeParse({ url: 'https://example.com' }).success).toBe(true)
  })
  it('rejects empty, oversized and malformed navigate requests', () => {
    expect(NavigateRequest.safeParse({ url: '' }).success).toBe(false)
    expect(NavigateRequest.safeParse({ url: 'x'.repeat(9000) }).success).toBe(false)
    expect(NavigateRequest.safeParse({}).success).toBe(false)
  })
  it('rejects a tabs state with missing fields', () => {
    expect(TabsState.safeParse({ tabs: [{ id: 1 }] }).success).toBe(false)
  })
  it('validates tab actions', () => {
    const place = { type: 'place', id: 1, before: null, group: null }
    expect(TabAction.safeParse(place).success).toBe(true)
    expect(TabAction.safeParse({ ...place, before: 'x' }).success).toBe(false)
    expect(TabAction.safeParse({ type: 'close' }).success).toBe(false)
    expect(TabAction.safeParse({ type: 'nope' }).success).toBe(false)
  })
  it('validates nav actions', () => {
    expect(NavAction.safeParse('back').success).toBe(true)
    expect(NavAction.safeParse('rm -rf').success).toBe(false)
  })
  it('validates find and history requests', () => {
    expect(
      FindAction.safeParse({ type: 'find', text: 'cat', forward: true, next: false }).success,
    ).toBe(true)
    expect(
      FindAction.safeParse({ type: 'find', text: '', forward: true, next: false }).success,
    ).toBe(false)
    expect(FindAction.safeParse({ type: 'stop' }).success).toBe(true)
    expect(HistoryGo.safeParse({ index: -1 }).success).toBe(false)
  })
})
