import { isLoadable } from './url'

export type ErrorKind = 'cert' | 'net' | 'crash'

export interface ErrorInfo {
  kind: ErrorKind
  code: number
  desc: string
  /** The page that failed. */
  url: string
}

const BASE = 'boogle://error/'

/** Chromium net errors -200..-299 are certificate problems. */
export const isCertError = (code: number): boolean => code <= -200 && code > -300

export const isErrorPage = (url: string): boolean => url.startsWith('boogle://error')

export function errorPageUrl(info: ErrorInfo): string {
  const q = new URLSearchParams({
    kind: info.kind,
    code: String(info.code),
    desc: info.desc,
    url: info.url,
  })
  return `${BASE}?${q}`
}

export function parseErrorUrl(url: string): ErrorInfo | null {
  if (!isErrorPage(url)) return null
  try {
    const q = new URL(url).searchParams
    const kind = q.get('kind')
    if (kind !== 'cert' && kind !== 'net' && kind !== 'crash') return null
    return {
      kind,
      code: Number(q.get('code')) || 0,
      desc: q.get('desc') ?? '',
      url: q.get('url') ?? '',
    }
  } catch {
    return null
  }
}

/** The address of the page behind an error page, if it's one we can retry. */
export function failedUrlOf(errorUrl: string): string | null {
  const info = parseErrorUrl(errorUrl)
  return info && isLoadable(info.url) ? info.url : null
}

export const escapeHtml = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return 'this site'
  }
}

/** Static, script-free error page. Certificate errors have no "proceed anyway" on purpose. */
export function errorPageHtml(info: ErrorInfo): string {
  const host = escapeHtml(hostOf(info.url))
  const desc = escapeHtml(info.desc)
  const retry = isLoadable(info.url) ? escapeHtml(info.url) : null
  let title: string
  let body: string
  let actions: string
  if (info.kind === 'cert') {
    title = 'Your connection isn’t private'
    body = `Boogle Woogle couldn’t verify the identity of <b>${host}</b>. Someone could be intercepting your connection, so the page was not loaded.`
    actions = '<a class="main" href="boogle://newtab">Back to safety</a>'
  } else if (info.kind === 'crash') {
    title = 'This tab crashed'
    body = 'Something went wrong while showing this page.'
    actions = retry
      ? `<a class="main" href="${retry}">Reload</a>`
      : '<a class="main" href="boogle://newtab">New tab</a>'
  } else {
    title = 'This site can’t be reached'
    body = `Couldn’t connect to <b>${host}</b>.`
    actions = retry ? `<a class="main" href="${retry}">Try again</a>` : ''
  }
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>
  html,body{height:100%;margin:0}
  body{display:grid;place-items:center;background:var(--tint-solid);color:var(--text);font:15px/1.5 system-ui,sans-serif}
  main{width:min(520px,86vw)}
  h1{font-weight:500;font-size:24px;margin:0 0 10px}
  p{margin:0 0 8px;opacity:.8}
  code{display:block;margin:14px 0 22px;font-size:12px;opacity:.5}
  a.main{display:inline-block;padding:8px 20px;border-radius:999px;background:var(--accent);color:var(--tint-solid);text-decoration:none;font-weight:500}
</style></head>
<body><main><h1>${escapeHtml(title)}</h1><p>${body}</p><code>${desc}</code>${actions}</main></body></html>`
}
