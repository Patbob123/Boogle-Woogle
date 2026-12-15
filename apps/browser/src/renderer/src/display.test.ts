import { describe, expect, it } from 'vitest'
import { describeUrl } from './display'

describe('describeUrl', () => {
  it('hides the scheme and www, splits host from path', () => {
    expect(describeUrl('https://www.example.com/a/b?q=1')).toEqual({
      kind: 'secure',
      host: 'example.com',
      rest: '/a/b?q=1',
    })
  })
  it('drops a bare trailing slash', () => {
    expect(describeUrl('https://example.com/').rest).toBe('')
  })
  it('flags plain http as insecure', () => {
    expect(describeUrl('http://example.com').kind).toBe('insecure')
  })
  it('handles empty and odd input', () => {
    expect(describeUrl('').kind).toBe('empty')
    expect(describeUrl('data:text/html,hi').kind).toBe('other')
    expect(describeUrl('not a url').kind).toBe('other')
  })
})
