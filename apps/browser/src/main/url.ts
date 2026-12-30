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

/**
 * Turns what was typed in the address bar into a loadable URL.
 * Full http(s) URLs pass through, bare hosts get https://, anything else becomes a search.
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
  const looksLikeHost =
    !/\s/.test(input) &&
    (/^localhost(:\d+)?(\/|$)/i.test(input) || /^[^\s/]+\.[a-z]{2,}(:\d+)?([/?#]|$)/i.test(input))
  if (looksLikeHost) {
    try {
      return new URL(`https://${input}`).toString()
    } catch {
      /* fall through to search */
    }
  }
  return searchUrl(input, engine)
}
