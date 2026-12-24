/** Window geometry shared by the main process. Sizes are in DIPs. */
export const INSET = 8
export const CHROME_HEIGHT = 76
export const BOOKMARKS_BAR_HEIGHT = 30
export const PROMPT_HEIGHT = 38
export const CARD_RADIUS = 12
/** Chrome's own limits for extension popups. */
const POPUP_MAX = { width: 800, height: 600 }
const POPUP_MIN = 25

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
): Bounds {
  const top = compact ? INSET : CHROME_HEIGHT + extra
  if (fullscreen) return { x: 0, y: 0, width, height }
  return {
    x: INSET,
    y: top,
    width: Math.max(0, width - INSET * 2),
    height: Math.max(0, height - top - INSET),
  }
}

/** Where an extension popup of the wanted size goes: under its button, and always inside the window. */
export function popupBounds(
  window: { width: number; height: number },
  wanted: { width: number; height: number },
  right: number,
): Bounds {
  const fit = (want: number, max: number, room: number) =>
    Math.max(POPUP_MIN, Math.min(Math.ceil(want), max, room))
  const width = fit(wanted.width, POPUP_MAX.width, window.width - INSET * 2)
  const height = fit(wanted.height, POPUP_MAX.height, window.height - CHROME_HEIGHT - INSET)
  const x = Math.max(INSET, Math.min(right, window.width - INSET) - width)
  return { x: Math.round(x), y: CHROME_HEIGHT, width, height }
}
