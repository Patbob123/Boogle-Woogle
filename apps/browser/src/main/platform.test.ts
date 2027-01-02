import { expect, it } from 'vitest'
import { hasBackdrop } from './platform'

it('knows which Windows can blur behind windows', () => {
  expect(hasBackdrop('10.0.26100')).toBe(true)
  expect(hasBackdrop('10.0.22621')).toBe(true)
  expect(hasBackdrop('10.0.19045')).toBe(false)
  expect(hasBackdrop('')).toBe(false)
})
