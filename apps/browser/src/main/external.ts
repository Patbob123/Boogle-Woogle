import type { Question } from '@boogle/protocol'
import { app, dialog, shell } from 'electron'

/** Asks in the window; the answer is the number of the button, and 0 is always "no". */
export type AskUser = (question: Omit<Question, 'id'>) => Promise<number>

/** Never handed to other programs: what a browser shows itself, and what can reach files or run code. */
const REFUSED = new Set(
  `http https ws wss ftp file filesystem blob data about javascript vbscript view-source boogle chrome
  chrome-extension chrome-untrusted devtools shell disk disks afp smb nfs hcp ms-help nntp
  mk res ie.http vnd.ms.radio ms-msdt ms-officecmd ms-appinstaller search search-ms`
    .split(/\s+/)
    .map((s) => `${s}:`),
)

/** Is this a link for another program, like mailto: or zoommtg: ? */
export function isExternal(url: string): boolean {
  const u = URL.parse(url)
  return !!u && url.length <= 8192 && !REFUSED.has(u.protocol)
}

/** The program the desktop would open this link in; empty when there is none. */
export const programFor = (url: string): string =>
  app.getApplicationNameForProtocol(url).replace(/\.desktop$/, '')

export async function launch(url: string): Promise<void> {
  await shell.openExternal(url).catch((e) => {
    dialog.showErrorBox('Could not open the link', e instanceof Error ? e.message : String(e))
  })
}

/** Opens the link in the program for it, if the user agrees. Returns whether they did. */
export async function openExternal(ask: AskUser, from: string, url: string): Promise<boolean> {
  const { href, protocol } = new URL(url)
  const program = programFor(href)
  if (!program) {
    await ask({
      icon: 'external',
      title: 'No program for this link',
      detail: `${from} wants to open a “${protocol}” link, but no program on this computer is set to open those.`,
      buttons: [{ label: 'OK' }],
    })
    return false
  }
  const answer = await ask({
    icon: 'external',
    title: `Open ${program}?`,
    detail: `${from} wants to open this link:\n${href.length > 200 ? `${href.slice(0, 200)}…` : href}`,
    buttons: [{ label: 'Cancel' }, { label: 'Open', look: 'main' }],
  })
  if (answer !== 1) return false
  await launch(href)
  return true
}
