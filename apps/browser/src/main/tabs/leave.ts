import type { WebContents } from 'electron'

/**
 * Chromium wants to know at once whether a page with unsaved changes may be left, which only a system
 * dialog could wait for. So the page always stays at first, and when the user does want to leave, what
 * they were doing is done again. Here the page keeps note of what that was. In a world of its own, so
 * the page's scripts can't change it.
 */
const WORLD = 992

const NOTE = `navigation.addEventListener('navigate', (e) => {
  if (e.destination.sameDocument) return
  const from = e.sourceElement
  globalThis.boogleNext = {
    type: e.navigationType,
    url: e.destination.url,
    key: e.destination.key,
    posts: !!e.formData,
    form: from instanceof HTMLFormElement ? from : from?.form,
  }
})`

const AGAIN = `(() => {
  const next = globalThis.boogleNext
  if (!next) return
  if (next.posts) { if (next.form) HTMLFormElement.prototype.submit.call(next.form) }
  else if (next.type === 'reload') location.reload()
  else if (next.type === 'traverse') navigation.traverseTo(next.key)
  else if (next.type === 'replace') location.replace(next.url)
  else location.assign(next.url)
})()`

const run = (wc: WebContents, code: string) =>
  wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code }]).catch(() => {})

export const noteNavigations = (wc: WebContents) => run(wc, NOTE)
/** Go where the page was going when it was stopped. */
export const navigateAgain = (wc: WebContents) => run(wc, AGAIN)
