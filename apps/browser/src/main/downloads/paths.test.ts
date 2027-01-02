import { join } from 'node:path'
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
    expect(uniquePath('/d', 'a.txt', () => false)).toBe(join('/d', 'a.txt'))
  })
  it('adds a counter instead of overwriting', () => {
    const taken = new Set([join('/d', 'a.txt'), join('/d', 'a (1).txt')])
    expect(uniquePath('/d', 'a.txt', (p) => taken.has(p))).toBe(join('/d', 'a (2).txt'))
  })
})

it('avoids names that mean something else on Windows', () => {
  expect(safeFileName('nul.txt', true)).toBe('_nul.txt')
  expect(safeFileName('a.exe. .', true)).toBe('a.exe')
  expect(safeFileName('console.log', true)).toBe('console.log')
  expect(safeFileName('aux.c', false)).toBe('aux.c')
})
