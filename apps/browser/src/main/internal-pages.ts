import { randomBytes } from 'node:crypto'
import { PageAction, type SearchEngineId } from '@boogle/protocol'
import { protocol, type Session } from 'electron'
import { errorPageHtml, parseErrorUrl } from './error-page'
import { historyHtml, newTabHtml, settingsHtml } from './pages/render'
import type { Profile } from './profile'
import { SEARCH_ENGINES } from './url'

/** Must run before the app is ready. */
export function registerInternalScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'boogle', privileges: { standard: true, secure: true } },
  ])
}

const ERROR_CSP = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'"
const PAGE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
const newTabCsp = (engine: SearchEngineId) =>
  `default-src 'none'; style-src 'unsafe-inline'; form-action ${new URL(SEARCH_ENGINES[engine].action).origin}; base-uri 'none'; frame-ancestors 'none'`

function page(html: string, csp: string): Response {
  return new Response(html, {
    headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': csp },
  })
}

// The internal pages have no preload and no IPC. They change things by posting forms back here,
// and this per-launch secret (which only our own pages ever contain) is what authorises a post.
const token = randomBytes(32).toString('hex')

function run(profile: Profile, a: PageAction): void {
  switch (a.action) {
    case 'settings.save': {
      const { action: _, ...patch } = a
      profile.settings.update(patch)
      break
    }
    case 'history.delete':
      profile.history.delete(a.url)
      break
  }
}

/** Serves the boogle:// pages for one session. Run once the app is ready. */
export function handleInternalScheme(ses: Session, profile: Profile): void {
  ses.protocol.handle('boogle', async (request) => {
    const url = new URL(request.url)
    if (request.method === 'POST') {
      const fields = Object.fromEntries(new URLSearchParams(await request.text()))
      if (fields.token !== token) return new Response('Forbidden', { status: 403 })
      const action = PageAction.safeParse(fields)
      if (!action.success) return new Response('Bad request', { status: 400 })
      run(profile, action.data)
      return new Response(null, {
        status: 303,
        headers: { location: `boogle://${url.host}${url.pathname}` },
      })
    }
    switch (url.host) {
      case 'newtab': {
        const engine = profile.settings.get().searchEngine
        return page(newTabHtml(engine, profile.history.frequent()), newTabCsp(engine))
      }
      case 'history': {
        const q = url.searchParams.get('q') ?? ''
        return page(historyHtml(token, q, profile.history.search(q)), PAGE_CSP)
      }
      case 'settings':
        return page(settingsHtml(token, profile.settings.get()), PAGE_CSP)
      case 'error': {
        const info = parseErrorUrl(request.url)
        if (info) return page(errorPageHtml(info), ERROR_CSP)
      }
    }
    return new Response('Not found', { status: 404 })
  })
}
