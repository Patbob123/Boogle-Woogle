/** Window geometry shared by the main process. Sizes are in DIPs. */
export const INSET = 8
export const CHROME_HEIGHT = 76
export const BOOKMARKS_BAR_HEIGHT = 30
export const PROMPT_HEIGHT = 38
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
  /** Height of the optional rows under the toolbar (bookmarks bar, permission prompt). */
  extra = 0,
): Bounds {
  const top = CHROME_HEIGHT + extra
  if (fullscreen) return { x: 0, y: 0, width, height }
  return {
    x: INSET,
    y: top,
    width: Math.max(0, width - INSET * 2),
    height: Math.max(0, height - top - INSET),
  }
}
