import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { newTabCsp, newTabHtml, siteName } from './newtab'

const NONE = { today: 0, week: 0, total: 0 }

it.each([null, 'secret'])(
  'allows exactly the scripts that are on the page (token: %s)',
  (token) => {
    const html = newTabHtml('duckduckgo', [], NONE, 55, null, token)
    const hashes = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(
      ([, script]) => `'sha256-${createHash('sha256').update(String(script)).digest('base64')}'`,
    )
    expect(hashes).toHaveLength(token ? 2 : 1)
    expect(newTabCsp('duckduckgo', token !== null)).toContain(`script-src ${hashes.join(' ')};`)
    expect(html.includes('id="memory"')).toBe(token !== null)
  },
)

it('shows the time, the counts and escaped titles', () => {
  const html = newTabHtml(
    'duckduckgo',
    [
      { url: 'https://a.test/', title: '<b>x', icon: null },
      { url: 'https://b.test/', title: '', icon: 'data:image/png;base64,AQI=' },
    ],
    { today: 3, week: 40, total: 12345 },
    80,
    null,
    null,
    new Date(2026, 11, 23, 9, 5),
  )
  expect(html).toContain('>09:05<')
  expect(html).toContain('Wednesday')
  expect(html).toContain('12,345')
  expect(html).toContain('&lt;b&gt;x')
  expect(html).not.toContain('<b>x')
  // A site without an icon gets its first letter, one without a title a short name.
  expect(html).toContain('data-letter="&lt;"')
  expect(html).toContain('<img src="data:image/png;base64,AQI="')
  expect(html).toContain('<span>B</span>')
})

it.each([
  ['https://www.twitch.tv/', 'Twitch'],
  ['https://drive.google.com/drive/u/0', 'Drive'],
  ['https://scratch.mit.edu/', 'Scratch'],
  ['https://en.wikipedia.org/wiki/Cat', 'Wikipedia'],
  ['https://x.com/', 'X'],
  ['https://www.bbc.co.uk/', 'Bbc'],
  ['http://192.168.1.1/', '192.168.1.1'],
  ['http://localhost:3000/', 'localhost:3000'],
])('names %s %s', (url, name) => {
  expect(siteName(url)).toBe(name)
})
