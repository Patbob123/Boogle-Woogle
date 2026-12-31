import type { SearchEngineId } from '@boogle/protocol'

export const SEARCH_ENGINES: Record<
  SearchEngineId,
  { name: string; action: string; param: string }
> = {
  duckduckgo: { name: 'DuckDuckGo', action: 'https://duckduckgo.com/', param: 'q' },
  google: { name: 'Google', action: 'https://www.google.com/search', param: 'q' },
  brave: { name: 'Brave Search', action: 'https://search.brave.com/search', param: 'q' },
  startpage: { name: 'Startpage', action: 'https://www.startpage.com/do/search', param: 'query' },
  bing: { name: 'Bing', action: 'https://www.bing.com/search', param: 'q' },
}

/** The built-in new tab page (served by the boogle:// scheme handler). */
export const NEWTAB_URL = 'boogle://newtab'

/** Chromium reports standard-scheme URLs with a trailing slash, so accept both spellings. */
export function isNewTab(url: string): boolean {
  return url === NEWTAB_URL || url === `${NEWTAB_URL}/`
}

export function searchUrl(query: string, engine: SearchEngineId = 'duckduckgo'): string {
  const e = SEARCH_ENGINES[engine]
  return `${e.action}?${e.param}=${encodeURIComponent(query)}`
}

const INTERNAL_HOSTS = new Set([
  'newtab',
  'history',
  'bookmarks',
  'settings',
  'privacy',
  'extensions',
])

/** One of boogle's own pages (not the error page, which only main may open). */
export function isInternalPage(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'boogle:' && INTERNAL_HOSTS.has(u.host)
  } catch {
    return false
  }
}

/** The page a reader page was made from; null for any other address. Only main opens reader pages. */
export function readerSource(url: string): string | null {
  if (!url.startsWith('boogle://reader/')) return null
  const source = URL.parse(url)?.searchParams.get('url')
  return source && isLoadable(source) ? source : null
}

/** A page of an installed extension. Only extensions and boogle itself open these, never websites. */
export function isExtensionPage(url: string): boolean {
  return url.startsWith('chrome-extension://')
}

/** Can a tab be navigated here? Web pages and boogle's own pages. */
export function isTabUrl(url: string): boolean {
  return isInternalPage(url) || isLoadable(url)
}
const ALLOWED_PROTOCOLS = new Set(['http:', 'https:'])

/** Is this a URL boogle may load in a tab? Everything else (javascript:, file:, data: ...) is refused. */
export function isLoadable(url: string): boolean {
  try {
    return ALLOWED_PROTOCOLS.has(new URL(url).protocol)
  } catch {
    return false
  }
}

/** Can this image be saved? Pages also make images themselves, as data: and blob: URLs. */
export function isSavableImage(url: string): boolean {
  return isLoadable(url) || /^(data:image\/|blob:)/i.test(url)
}

/** What a site is told about the page its image is on: the address for the page's own site, else the origin. */
export function refererFor(page: string, target: string): string | null {
  if (!isLoadable(page) || !isLoadable(target)) return null
  const [from, to] = [new URL(page), new URL(target)]
  if (from.origin === to.origin) return `${from.origin}${from.pathname}${from.search}`
  return from.protocol === 'https:' && to.protocol === 'http:' ? null : `${from.origin}/`
}

/** Hosts on this computer or the local network, which can't get a certificate. */
export function isLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '')
  if (host.startsWith('['))
    // Loopback, unique local (fc00::/7) and link-local (fe80::/10).
    return host === '[::1]' || /^\[(f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):/.test(host)
  if (/^[\d.]+$/.test(host)) {
    const [a = 0, b = 0] = host.split('.').map(Number)
    return (
      a === 127 ||
      a === 10 ||
      a === 0 ||
      (a === 192 && b === 168) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 169 && b === 254)
    )
  }
  return !host.includes('.') || /\.(local|localhost|lan|internal|test|home\.arpa)$/.test(host)
}

/** Does this look like the start of an address: a name with a dot, an IP address, or a name with a port? */
function looksLikeHost(input: string): boolean {
  const host = /^[^/?#]*/.exec(input)?.[0] ?? ''
  // A space, or an @ as in an email address.
  if (/[\s@]/.test(host)) return false
  return (
    /^localhost(:\d+)?$/i.test(host) ||
    /^\[[0-9a-f:.]+\](:\d+)?$/i.test(host) ||
    /^(\d{1,3}\.){3}\d{1,3}(:\d+)?$/.test(host) ||
    /^[^:]+\.[a-z]{2,}(:\d+)?$/i.test(host) ||
    // Like router:8080, but not 3:2.
    /^(?=.*[a-z])[a-z0-9-]+:\d{2,5}$/i.test(host)
  )
}

/**
 * Turns what was typed in the address bar into a loadable URL.
 * Full http(s) URLs pass through, bare hosts get https:// (local ones http://), anything else becomes a search.
 * Returns null for URLs with a scheme we refuse (javascript:, file: ...).
 */
export function resolveInput(raw: string, engine: SearchEngineId = 'duckduckgo'): string | null {
  const input = raw.trim()
  if (!input) return null
  if (isInternalPage(input)) return input
  if (
    /^[a-z][a-z0-9+.-]*:\/\//i.test(input) ||
    /^(javascript|data|file|blob|about|vbscript):/i.test(input)
  ) {
    return isLoadable(input) ? new URL(input).toString() : null
  }
  if (looksLikeHost(input) && !/\s/.test(input)) {
    // Things on the local network rarely have a certificate, and nothing leaves it.
    const u = URL.parse(`https://${input}`)
    if (u && isLocalHost(u.hostname)) return new URL(`http://${input}`).toString()
    if (u) return u.toString()
  }
  return searchUrl(input, engine)
}

/**
 * Where text that was dragged from a page leads. The page can have changed what is dragged, so unlike what
 * the user types, it never opens one of boogle's own pages.
 */
export function resolveDrop(raw: string, engine: SearchEngineId = 'duckduckgo'): string {
  const text = raw.replace(/\s+/g, ' ').trim()
  const url = isInternalPage(text) ? null : resolveInput(text, engine)
  // More words than this don't find more, and make an address servers refuse.
  return url && !url.startsWith(searchUrl('', engine))
    ? url
    : searchUrl(text.slice(0, 1000), engine)
}
