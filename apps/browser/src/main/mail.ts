import type { MailApp } from '@boogle/protocol'

/** The sites boogle can write a mail on. */
export const WEBMAIL = {
  gmail: 'Gmail',
  outlook: 'Outlook',
  yahoo: 'Yahoo Mail',
  proton: 'Proton Mail',
} as const satisfies Partial<Record<MailApp, string>>
export type Webmail = keyof typeof WEBMAIL

export const isWebmail = (app: MailApp): app is Webmail => app in WEBMAIL

/** The page of a mail site for a new message, filled in from a mailto: link. */
export function composeUrl(site: Webmail, mailto: string): string {
  // Proton reads the link itself.
  if (site === 'proton') return `https://mail.proton.me/inbox/#mailto=${encodeURIComponent(mailto)}`
  const { pathname, search } = new URL(mailto)
  const given = new Map<string, string>()
  // In these links a plus is just a plus, not a space.
  for (const [k, v] of new URLSearchParams(search.replaceAll('+', '%2B')))
    given.set(k.toLowerCase(), v)
  let to = pathname
  try {
    to = decodeURIComponent(pathname)
  } catch {
    // Not encoded properly: use it as it is.
  }
  to = [to, given.get('to')].filter(Boolean).join(',')
  const [base, names] = {
    gmail: ['https://mail.google.com/mail/?view=cm&fs=1&tf=cm', { subject: 'su' }],
    outlook: ['https://outlook.live.com/mail/0/deeplink/compose?', {}],
    yahoo: ['https://compose.mail.yahoo.com/?', {}],
  }[site] as [string, Record<string, string>]
  const fields = {
    to,
    ...Object.fromEntries(['cc', 'bcc', 'subject', 'body'].map((k) => [k, given.get(k)])),
  }
  const query = Object.entries(fields)
    .filter(([, v]) => v)
    .map(([k, v]) => `${names[k] ?? k}=${encodeURIComponent(v as string)}`)
    .join('&')
  return base + (base.endsWith('?') ? '' : '&') + query
}

/** Is this the name of a program for mail? Without one, desktops pass mail links to some browser. */
export function isMailProgram(name: string): boolean {
  return !!name && !/firefox|brave|chrom|vivaldi|opera|edge|browser|boogle/i.test(name)
}
