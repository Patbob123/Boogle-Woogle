/** Window geometry shared by the main process. Sizes are in DIPs. */
export const INSET = 8
export const CHROME_HEIGHT = 76
export const BOOKMARKS_BAR_HEIGHT = 30
export const PROMPT_HEIGHT = 38
export const CARD_RADIUS = 12
/** Zen Mode's sidebar: a 248 px panel with a gap on both sides, from the window's edge to the page card. */
export const SIDEBAR_WIDTH = 264
export type Side = 'left' | 'right'
/** Chrome's own limits for extension popups. */
const POPUP_MAX = { width: 800, height: 600 }
const POPUP_MIN = 25
/** The row of buttons at the bottom of the sidebar, and the gap under it. */
export const ZEN_FOOTER = 54

export interface Bounds {
  x: number
  y: number
  width: number
  height: number
}

/** Where the page card goes inside a window of the given content size. */
export function pageBounds(
  width: number,
  height: number,
  fullscreen: boolean,
  /** Height of the optional rows under the toolbar (bookmarks bar, permission prompt). */
  extra = 0,
  /** Compact mode: no rows at all, so the card gets their space. */
  compact = false,
  /** Zen Mode: the bars are beside the card instead of above it. */
  zen: Side | null = null,
): Bounds {
  if (fullscreen) return { x: 0, y: 0, width, height }
  const top = compact ? INSET : (zen ? INSET : CHROME_HEIGHT) + extra
  const sidebar = zen && !compact ? SIDEBAR_WIDTH : INSET
  return {
    x: zen === 'left' ? sidebar : INSET,
    y: top,
    width: Math.max(0, width - INSET - sidebar),
    height: Math.max(0, height - top - INSET),
  }
}

/** Where an extension popup of the wanted size goes: by its button, and always inside the window. */
export function popupBounds(
  window: { width: number; height: number },
  wanted: { width: number; height: number },
  right: number,
  /** The button is at the bottom of the window (Zen Mode), so it opens upwards. */
  up = false,
): Bounds {
  const fit = (want: number, max: number, room: number) =>
    Math.max(POPUP_MIN, Math.min(Math.ceil(want), max, room))
  const width = fit(wanted.width, POPUP_MAX.width, window.width - INSET * 2)
  const height = fit(wanted.height, POPUP_MAX.height, window.height - CHROME_HEIGHT - INSET)
  const x = Math.max(INSET, Math.min(right, window.width - INSET) - width)
  const y = up ? window.height - ZEN_FOOTER - height : CHROME_HEIGHT
  return { x: Math.round(x), y, width, height }
}
