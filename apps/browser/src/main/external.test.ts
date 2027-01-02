import { expect, it, vi } from 'vitest'

vi.mock('electron', () => ({}))

import { isExternal } from './external'

it('hands over links for other programs', () => {
  for (const url of ['mailto:a@b.test', 'zoommtg://zoom.us/join?x=1', 'discord://-/', 'tel:123'])
    expect(isExternal(url), url).toBe(true)
})
it('keeps web addresses, files and scripts to itself', () => {
  for (const url of [
    'https://a.test/',
    'FILE:///etc/passwd',
    'javascript:alert(1)',
    'data:text/html,x',
    'smb://host/share',
    'search-ms:query=x',
    'ms-msdt:/id',
    'boogle://settings',
    'nonsense',
    `mailto:${'a'.repeat(9000)}`,
  ])
    expect(isExternal(url), url.slice(0, 40)).toBe(false)
})
