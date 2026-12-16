/** Window geometry shared by the main process. Sizes are in DIPs. */
export const INSET = 8
export const CHROME_HEIGHT = 76
export const BOOKMARKS_BAR_HEIGHT = 30
export const CARD_RADIUS = 12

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
  bookmarksBar = false,
): Bounds {
  const top = CHROME_HEIGHT + (bookmarksBar ? BOOKMARKS_BAR_HEIGHT : 0)
  if (fullscreen) return { x: 0, y: 0, width, height }
  return {
    x: INSET,
    y: top,
    width: Math.max(0, width - INSET * 2),
    height: Math.max(0, height - top - INSET),
  }
}
