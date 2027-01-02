import { expect, it, vi } from 'vitest'

vi.mock('electron', () => ({}))

import { windowsDefaultBrowser } from './default-browser-windows'

const registry = (values: Record<string, string>) => async (_key: string, value: string) => {
  const found = values[value]
  if (!found) throw new Error('not found')
  return `\r\nHKEY_CURRENT_USER\\Software\\X\r\n    ${value}    REG_SZ    ${found}\r\n\r\n`
}

it('reads from the registry whether boogle is installed and chosen', async () => {
  const installed = { 'Boogle Woogle': 'Software\\x\\Capabilities' }
  expect(await windowsDefaultBrowser(registry({}))).toBe('unavailable')
  expect(await windowsDefaultBrowser(registry(installed))).toBe('no')
  expect(await windowsDefaultBrowser(registry({ ...installed, ProgId: 'ChromeHTML' }))).toBe('no')
  expect(await windowsDefaultBrowser(registry({ ...installed, ProgId: 'BoogleURL' }))).toBe('yes')
})
