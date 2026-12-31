import type { SearchEngineId, Suggestion, TabInfo } from '@boogle/protocol'
import type { Profile } from './profile'

/** Open tabs, bookmarks and history matching the text, deduplicated by URL in that order. */
export function localSuggestions(
  text: string,
  tabs: TabInfo[],
  activeId: number | null,
  profile: Pick<Profile, 'history' | 'bookmarks'>,
  limit = 6,
): Suggestion[] {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const out = new Map<string, Suggestion>()
  for (const t of tabs) {
    const hay = `${t.title} ${t.url}`.toLowerCase()
    if (t.id === activeId || !/^https?:/.test(t.url) || !words.every((w) => hay.includes(w)))
      continue
    if (out.size < 3) out.set(t.url, { kind: 'tab', title: t.title, url: t.url, tabId: t.id })
  }
  for (const b of profile.bookmarks.search(text, 3)) {
    if (b.url && !out.has(b.url))
      out.set(b.url, { kind: 'bookmark', title: b.title || b.url, url: b.url })
  }
  for (const h of profile.history.frequent(text, limit)) {
    if (!out.has(h.url)) out.set(h.url, { kind: 'history', title: h.title, url: h.url })
  }
  return [...out.values()].slice(0, limit)
}

/**
 * May this text be sent to the search engine for suggestions? Never anything that could be an
 * address: URLs, hosts and paths can name private machines or carry tokens.
 */
export function mayQueryEngine(text: string): boolean {
  const t = text.trim()
  if (!t || t.length > 100) return false
  if (/[:/\\@]/.test(t)) return false
  if (/^\S+\.\S+$/.test(t) || /^localhost$/i.test(t)) return false
  return true
}

const ENDPOINTS: Partial<Record<SearchEngineId, (q: string) => string>> = {
  duckduckgo: (q) => `https://duckduckgo.com/ac/?type=list&q=${q}`,
  google: (q) => `https://suggestqueries.google.com/complete/search?client=firefox&q=${q}`,
  brave: (q) => `https://search.brave.com/api/suggest?q=${q}`,
  bing: (q) => `https://api.bing.com/osjson.aspx?query=${q}`,
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>

export async function engineSuggestions(
  text: string,
  engine: SearchEngineId,
  fetcher: Fetch,
): Promise<Suggestion[]> {
  const endpoint = ENDPOINTS[engine]
  if (!endpoint || !mayQueryEngine(text)) return []
  try {
    const res = await fetcher(endpoint(encodeURIComponent(text.trim())), {
      credentials: 'omit',
      signal: AbortSignal.timeout(2500),
    })
    if (!res.ok) return []
    // All four answer in the OpenSearch shape: [query, [suggestion, ...], ...]
    const body: unknown = await res.json()
    const list = Array.isArray(body) && Array.isArray(body[1]) ? (body[1] as unknown[]) : []
    return [...new Set(list.filter((s): s is string => typeof s === 'string'))]
      .slice(0, 5)
      .map((s) => ({ kind: 'search', title: s, url: '' }))
  } catch {
    return []
  }
}
