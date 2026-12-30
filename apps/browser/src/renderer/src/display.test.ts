import { describe, expect, it } from 'vitest'
import { describeUrl, tintPath } from './display'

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

it('leaves the page cards out of the window tint', () => {
  const card = { x: 8, y: 76, width: 1264, height: 716 }
  expect(tintPath(1280, 800, [card])).toContain('M0 0H1280V800H0ZM20 76H1260')
  expect(tintPath(1280, 800, [card, { ...card, x: 600, width: 400 }])).toContain('ZM612 76H988')
  // Too small for a card: no hole.
  expect(tintPath(30, 100, [{ x: 8, y: 76, width: 14, height: 16 }])).toBe(
    "path(evenodd, 'M0 0H30V100H0Z')",
  )
})
