/** Window geometry shared by the main process. Sizes are in DIPs. */
export const INSET = 8
export const CHROME_HEIGHT = 76
export const CARD_RADIUS = 12

export interface Bounds {
  x: number
  y: number
  width: number
  height: number
}

/** Where the page card goes inside a window of the given content size. */
export function pageBounds(width: number, height: number, fullscreen: boolean): Bounds {
  if (fullscreen) return { x: 0, y: 0, width, height }
  return {
    x: INSET,
    y: CHROME_HEIGHT,
    width: Math.max(0, width - INSET * 2),
    height: Math.max(0, height - CHROME_HEIGHT - INSET),
  }
}
