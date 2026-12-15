const SEARCH_URL = 'https://duckduckgo.com/?q='
const ALLOWED_PROTOCOLS = new Set(['http:', 'https:'])

/** Is this a URL boogle may load in a tab? Everything else (javascript:, file:, data: ...) is refused. */
export function isLoadable(url: string): boolean {
  try {
    return ALLOWED_PROTOCOLS.has(new URL(url).protocol)
  } catch {
    return false
  }
}

/**
 * Turns what was typed in the address bar into a loadable URL.
 * Full http(s) URLs pass through, bare hosts get https://, anything else becomes a search.
 * Returns null for URLs with a scheme we refuse (javascript:, file: ...).
 */
export function resolveInput(raw: string): string | null {
  const input = raw.trim()
  if (!input) return null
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
  return SEARCH_URL + encodeURIComponent(input)
}
