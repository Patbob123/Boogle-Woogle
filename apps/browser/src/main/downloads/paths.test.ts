import { describe, expect, it } from 'vitest'
import { safeFileName, uniquePath } from './paths'

describe('safeFileName', () => {
  it('strips directories and bad characters', () => {
    expect(safeFileName('../../etc/passwd')).toBe('passwd')
    expect(safeFileName('a<b>c.txt')).toBe('a_b_c.txt')
    expect(safeFileName('C:\\x\\y.zip')).toBe('y.zip')
  })
  it('never returns an empty or dot name', () => {
    expect(safeFileName('')).toBe('download')
    expect(safeFileName('..')).toBe('download')
  })
})

describe('uniquePath', () => {
  it('keeps the name when free', () => {
    expect(uniquePath('/d', 'a.txt', () => false)).toBe('/d/a.txt')
  })
  it('adds a counter instead of overwriting', () => {
    const taken = new Set(['/d/a.txt', '/d/a (1).txt'])
    expect(uniquePath('/d', 'a.txt', (p) => taken.has(p))).toBe('/d/a (2).txt')
  })
})
