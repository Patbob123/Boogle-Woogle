import { backOut, cubicOut } from 'svelte/easing'
import type { TransitionConfig } from 'svelte/transition'

const calm = window.matchMedia('(prefers-reduced-motion: reduce)')

export const duration = (ms: number): number => (calm.matches ? 0 : ms)

/** A popover springs open from its `transform-origin`. */
export function pop(_node: Element): TransitionConfig {
  return {
    duration: duration(190),
    easing: backOut,
    css: (t) => `opacity:${Math.min(1, t * 1.5)};transform:scale(${0.88 + 0.12 * t})`,
  }
}

const size = (t: number, width: number) =>
  `max-width:${t * width}px;min-width:0;padding-inline:${t * 13}px ${t * 10}px;opacity:${t};overflow:hidden`

/** In a sidebar it is the height that changes. */
function sizeOf(node: Element, vertical: boolean): (t: number) => string {
  const { width, height } = getComputedStyle(node)
  if (vertical)
    return (t) => `height:${t * Number.parseFloat(height)}px;opacity:${t};overflow:hidden`
  return (t) => size(t, Number.parseFloat(width))
}

interface TabMotion {
  vertical: boolean
  /** For the tabs a window starts with. */
  skip?: boolean
}

/** A tab grows out of nothing when it opens. */
export function grow(node: Element, { skip, vertical }: TabMotion): TransitionConfig {
  return { duration: skip ? 0 : duration(170), easing: cubicOut, css: sizeOf(node, vertical) }
}

/** A closing tab shrinks away, and the others follow as it does. */
export function shrink(node: Element, { vertical }: TabMotion): TransitionConfig {
  const at = sizeOf(node, vertical)
  return {
    duration: duration(140),
    easing: cubicOut,
    css: (t) => `${at(t)};pointer-events:none`,
  }
}

/** Tabs slide to their new place. Unlike svelte's flip it never scales, which would squash the titles. */
export function slide(_node: Element, { from, to }: { from: DOMRect; to: DOMRect }) {
  const dx = from.left - to.left
  const dy = from.top - to.top
  return {
    duration: Math.hypot(dx, dy) < 1 ? 0 : duration(170),
    easing: cubicOut,
    css: (_t: number, u: number) => `transform:translate(${u * dx}px,${u * dy}px)`,
  }
}
