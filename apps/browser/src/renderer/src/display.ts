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
 * The window's tint as a clip path: everything except the page card. Menus raise this UI above the
 * page, and a tint across the card would dim the page whenever one opens.
 */
export function tintPath(
  width: number,
  height: number,
  top: number,
  /** How far the card is from the left and right edges. */
  sides: { left: number; right: number } = { left: 8, right: 8 },
): string {
  const inset = 8
  const r = 12
  const { left } = sides
  const right = width - sides.right
  const bottom = height - inset
  const outer = `M0 0H${width}V${height}H0Z`
  if (right - left < 2 * r || bottom - top < 2 * r) return `path('${outer}')`
  const corner = (x: number, y: number) => `a${r} ${r} 0 0 1 ${x} ${y}`
  return `path(evenodd, '${outer}M${left + r} ${top}H${right - r}${corner(r, r)}V${bottom - r}${corner(-r, r)}H${left + r}${corner(-r, -r)}V${top + r}${corner(r, -r)}Z')`
}
