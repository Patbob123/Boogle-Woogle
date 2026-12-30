import { describe, expect, it } from 'vitest'
import { type KeyInput, shortcutFor } from './shortcuts'

const k = (key: string, mods: Partial<KeyInput> = {}): KeyInput => ({
  type: 'keyDown',
  key,
  control: false,
  shift: false,
  alt: false,
  meta: false,
  ...mods,
})

describe('shortcutFor', () => {
  it('maps tab shortcuts', () => {
    expect(shortcutFor(k('t', { control: true }))).toEqual({ type: 'newTab' })
    expect(shortcutFor(k('T', { control: true, shift: true }))).toEqual({ type: 'reopenTab' })
    expect(shortcutFor(k('w', { control: true }))).toEqual({ type: 'closeTab' })
    expect(shortcutFor(k('Tab', { control: true }))).toEqual({ type: 'nextTab' })
    expect(shortcutFor(k('Tab', { control: true, shift: true }))).toEqual({ type: 'prevTab' })
    expect(shortcutFor(k('3', { control: true }))).toEqual({ type: 'gotoTab', n: 3 })
  })
  it('opens the developer tools and quits', () => {
    expect(shortcutFor(k('F12'))).toEqual({ type: 'devtools' })
    expect(shortcutFor(k('I', { control: true, shift: true }))).toEqual({ type: 'devtools' })
    expect(shortcutFor(k('i', { control: true }))).toBeNull()
    expect(shortcutFor(k('q', { control: true }))).toEqual({ type: 'quit' })
  })
  it('maps navigation', () => {
    expect(shortcutFor(k('ArrowLeft', { alt: true }))).toEqual({ type: 'nav', action: 'back' })
    expect(shortcutFor(k('F5'))).toEqual({ type: 'nav', action: 'reload' })
    expect(shortcutFor(k('r', { control: true, shift: true }))).toEqual({
      type: 'nav',
      action: 'hardReload',
    })
    expect(shortcutFor(k('l', { control: true }))).toEqual({ type: 'focusOmnibox' })
    expect(shortcutFor(k('p', { control: true }))).toEqual({ type: 'print' })
    expect(shortcutFor(k('P', { control: true, shift: true }))).toEqual({ type: 'pip' })
    expect(shortcutFor(k('r', { control: true, alt: true }))).toEqual({ type: 'reader' })
    expect(shortcutFor(k('c', { control: true, alt: true }))).toEqual({ type: 'compact' })
    expect(shortcutFor(k('z', { control: true, alt: true }))).toEqual({ type: 'zen' })
    expect(shortcutFor(k('s', { control: true, alt: true }))).toEqual({ type: 'split' })
    expect(shortcutFor(k('b', { control: true, alt: true }))).toEqual({ type: 'burn' })
    expect(shortcutFor(k('S', { control: true, shift: true }))).toEqual({ type: 'screenshot' })
  })
  it('maps find, zoom and new window', () => {
    expect(shortcutFor(k('f', { control: true }))).toEqual({ type: 'find' })
    expect(shortcutFor(k('=', { control: true }))).toEqual({ type: 'zoom', action: 'in' })
    expect(shortcutFor(k('+', { control: true, shift: true }))).toEqual({
      type: 'zoom',
      action: 'in',
    })
    expect(shortcutFor(k('-', { control: true }))).toEqual({ type: 'zoom', action: 'out' })
    expect(shortcutFor(k('0', { control: true }))).toEqual({ type: 'zoom', action: 'reset' })
    expect(shortcutFor(k('n', { control: true }))).toEqual({ type: 'newWindow' })
  })
  it('ignores plain keys, key-ups and the meta key', () => {
    expect(shortcutFor(k('t'))).toBeNull()
    expect(shortcutFor({ ...k('t', { control: true }), type: 'keyUp' })).toBeNull()
    expect(shortcutFor(k('t', { control: true, meta: true }))).toBeNull()
  })
})
