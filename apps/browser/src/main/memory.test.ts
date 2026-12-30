import { expect, test, vi } from 'vitest'
import { ownBytes } from './memory'

vi.mock('electron', () => ({ app: {} }))

test('a process counts for its own memory, without what it shares', () => {
  expect(ownBytes('300000 5000 2000 40 0 9000 0\n')).toBe(3000 * 4096)
  expect(ownBytes('')).toBeNull()
  expect(ownBytes('nonsense x y')).toBeNull()
})
