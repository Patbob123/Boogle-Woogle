import { describe, expect, it } from 'vitest'
import { CHROME_HEIGHT, INSET, pageBounds, popupBounds, SIDEBAR_WIDTH } from './layout'

describe('pageBounds', () => {
  it('insets the page card below the chrome', () => {
    expect(pageBounds(1000, 700, false)).toEqual({
      x: INSET,
      y: CHROME_HEIGHT,
      width: 1000 - INSET * 2,
      height: 700 - CHROME_HEIGHT - INSET,
    })
  })
  it('takes the space of the bars in compact mode', () => {
    expect(pageBounds(1000, 700, false, 30, true)).toEqual({
      x: INSET,
      y: INSET,
      width: 1000 - INSET * 2,
      height: 700 - INSET * 2,
    })
  })
  it('leaves room for the sidebar in Zen Mode, on either side', () => {
    const card = { y: INSET, width: 1000 - INSET - SIDEBAR_WIDTH, height: 700 - INSET * 2 }
    expect(pageBounds(1000, 700, false, 0, false, 'right')).toEqual({ x: INSET, ...card })
    expect(pageBounds(1000, 700, false, 0, false, 'left')).toEqual({ x: SIDEBAR_WIDTH, ...card })
    expect(pageBounds(1000, 700, false, 0, true, 'left')).toEqual({
      ...card,
      x: INSET,
      width: 1000 - INSET * 2,
    })
  })
  it('opens extension popups upwards from the sidebar', () => {
    const b = popupBounds({ width: 1000, height: 700 }, { width: 300, height: 200 }, 900, true)
    expect(b).toEqual({ x: 600, y: 446, width: 300, height: 200 })
  })
  it('fills the window in fullscreen', () => {
    expect(pageBounds(1000, 700, true)).toEqual({ x: 0, y: 0, width: 1000, height: 700 })
  })
  it('never returns negative sizes', () => {
    const b = pageBounds(4, 4, false)
    expect(b.width).toBe(0)
    expect(b.height).toBe(0)
  })
})
