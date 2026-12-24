import { expect, it, vi } from 'vitest'

vi.mock('electron', () => ({}))

import { pdfName } from './print'

it('makes a safe file name out of a page title', () => {
  expect(pdfName('News / today')).toBe('News today.pdf')
  expect(pdfName('../../etc/passwd')).toBe('etc passwd.pdf')
  expect(pdfName(' \n')).toBe('page.pdf')
})
