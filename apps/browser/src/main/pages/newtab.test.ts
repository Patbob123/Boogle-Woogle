import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { newTabCsp, newTabHtml } from './newtab'

const NONE = { today: 0, week: 0, total: 0 }

it('allows exactly the script that is on the page', () => {
  const script = /<script>([\s\S]*?)<\/script>/.exec(newTabHtml('duckduckgo', [], NONE, 55))?.[1]
  const hash = createHash('sha256').update(String(script)).digest('base64')
  expect(newTabCsp('duckduckgo')).toContain(`script-src 'sha256-${hash}';`)
})

it('shows the time, the counts and escaped titles', () => {
  const html = newTabHtml(
    'duckduckgo',
    [{ url: 'https://a.test/', title: '<b>x', visitedAt: 0, visits: 1 }],
    { today: 3, week: 40, total: 12345 },
    80,
    new Date(2026, 11, 23, 9, 5),
  )
  expect(html).toContain('>09:05<')
  expect(html).toContain('Wednesday')
  expect(html).toContain('12,345')
  expect(html).toContain('&lt;b&gt;x')
  expect(html).not.toContain('<b>x')
})
