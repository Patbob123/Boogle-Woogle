import type { Rect } from '../../split'

export interface UrlDisplay {
  kind: 'empty' | 'secure' | 'insecure' | 'other'
  /** The part to emphasise (the domain). */
  host: string
  /** Path, query and hash, shown muted. */
  rest: string
}

/** How the omnibox shows a URL when it isn't being edited: scheme hidden, domain highlighted. */
export function describeUrl(url: string): UrlDisplay {
  if (!url) return { kind: 'empty', host: '', rest: '' }
  try {
    const u = new URL(url)
    if (u.protocol !== 'https:' && u.protocol !== 'http:')
      return { kind: 'other', host: url, rest: '' }
    const host = u.host.replace(/^www\./, '')
    const rest = u.pathname === '/' && !u.search && !u.hash ? '' : u.pathname + u.search + u.hash
    return { kind: u.protocol === 'https:' ? 'secure' : 'insecure', host, rest }
  } catch {
    return { kind: 'other', host: url, rest: '' }
  }
}

/**
 * The window's tint as a clip path: everything except the page cards. Menus raise this UI above the
 * page, and a tint across a card would dim the page whenever one opens.
 */
export function tintPath(width: number, height: number, cards: Rect[]): string {
  const r = 12
  const corner = (x: number, y: number) => `a${r} ${r} 0 0 1 ${x} ${y}`
  const holes = cards
    .filter((c) => c.width >= 2 * r && c.height >= 2 * r)
    .map(({ x, y, width: w, height: h }) => {
      const [right, bottom] = [x + w, y + h]
      return `M${x + r} ${y}H${right - r}${corner(r, r)}V${bottom - r}${corner(-r, r)}H${x + r}${corner(-r, -r)}V${y + r}${corner(r, -r)}Z`
    })
  return `path(evenodd, 'M0 0H${width}V${height}H0Z${holes.join('')}')`
}
