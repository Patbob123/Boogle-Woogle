import { describe, expect, it } from 'vitest'
import { NavigateRequest, TabState } from './ipc'

describe('ipc schemas', () => {
  it('accepts a navigate request', () => {
    expect(NavigateRequest.safeParse({ url: 'https://example.com' }).success).toBe(true)
  })
  it('rejects empty, oversized and malformed navigate requests', () => {
    expect(NavigateRequest.safeParse({ url: '' }).success).toBe(false)
    expect(NavigateRequest.safeParse({ url: 'x'.repeat(9000) }).success).toBe(false)
    expect(NavigateRequest.safeParse({}).success).toBe(false)
  })
  it('rejects a tab state with missing fields', () => {
    expect(TabState.safeParse({ url: 'a' }).success).toBe(false)
  })
})
