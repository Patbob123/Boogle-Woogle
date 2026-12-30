import { expect, it, vi } from 'vitest'

vi.mock('electron', () => ({}))

import { fileName } from './print'

it('makes a safe file name out of a page title', () => {
  expect(fileName('News / today', 'pdf')).toBe('News today.pdf')
  expect(fileName('../../etc/passwd', 'pdf')).toBe('etc passwd.pdf')
  expect(fileName(' \n', 'pdf')).toBe('page.pdf')
})
