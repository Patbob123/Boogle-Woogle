import { expect, it } from 'vitest'
import { composeUrl, isMailProgram } from './mail'

const LINK = 'mailto:a%2Bb@c.test?subject=1+1%20%26%202&Body=two%0Alines&cc=d@e.test'

it('fills in a new message on a mail site', () => {
  const gmail = new URL(composeUrl('gmail', LINK))
  expect(gmail.host).toBe('mail.google.com')
  expect(Object.fromEntries(gmail.searchParams)).toMatchObject({
    to: 'a+b@c.test',
    su: '1+1 & 2',
    body: 'two\nlines',
    cc: 'd@e.test',
  })
  const outlook = new URL(composeUrl('outlook', LINK))
  expect(outlook.searchParams.get('subject')).toBe('1+1 & 2')
  expect(composeUrl('proton', LINK)).toBe(
    `https://mail.proton.me/inbox/#mailto=${encodeURIComponent(LINK)}`,
  )
})
it('copes with an empty link and with broken encoding', () => {
  expect(composeUrl('yahoo', 'mailto:')).toBe('https://compose.mail.yahoo.com/?')
  expect(composeUrl('yahoo', 'mailto:100%@a.test')).toContain('to=100%25%40a.test')
})
it('does not take a browser for a mail program', () => {
  for (const name of ['', 'org.mozilla.firefox', 'brave-browser', 'Boogle Woogle'])
    expect(isMailProgram(name), name).toBe(false)
  for (const name of ['org.mozilla.Thunderbird', 'org.kde.kmail2'])
    expect(isMailProgram(name), name).toBe(true)
})
