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

/** A tab grows out of nothing when it opens. `skip` is for the tabs a window starts with. */
export function grow(node: Element, { skip }: { skip: boolean }): TransitionConfig {
  const width = Number.parseFloat(getComputedStyle(node).width)
  return { duration: skip ? 0 : duration(170), easing: cubicOut, css: (t) => size(t, width) }
}

/** A closing tab shrinks away, and the others follow as it does. */
export function shrink(node: Element): TransitionConfig {
  const width = Number.parseFloat(getComputedStyle(node).width)
  return {
    duration: duration(140),
    easing: cubicOut,
    css: (t) => `${size(t, width)};pointer-events:none`,
  }
}

/** Tabs slide to their new place. Unlike svelte's flip it never scales, which would squash the titles. */
export function slide(_node: Element, { from, to }: { from: DOMRect; to: DOMRect }) {
  const dx = from.left - to.left
  return {
    duration: Math.abs(dx) < 1 ? 0 : duration(170),
    easing: cubicOut,
    css: (_t: number, u: number) => `transform:translateX(${u * dx}px)`,
  }
}
