import type { MenuCommand } from '@boogle/protocol'

/** Keyboard shortcuts (Chromium's standard set). Pure, so it can be tested without Electron. */
export type Command =
  | { type: 'newTab' }
  | { type: 'closeTab' }
  | { type: 'reopenTab' }
  | { type: 'nextTab' }
  | { type: 'prevTab' }
  | { type: 'gotoTab'; n: number } // 1-8, or 9 = last
  | { type: 'nav'; action: 'back' | 'forward' | 'reload' | 'hardReload' }
  | { type: 'focusOmnibox' }
  | { type: 'fullscreen' }
  | { type: 'devtools' }
  | { type: 'find' }
  | { type: 'zoom'; action: 'in' | 'out' | 'reset' }
  | { type: 'newWindow' }
  | { type: 'newPrivateWindow' }
  | { type: 'openPage'; url: string }
  | { type: 'bookmark' }
  | { type: 'bookmarksBar' }
  | { type: 'compact' }
  | { type: 'zen' }
  | { type: 'split' }
  | { type: 'burn' }
  /** `at` is the point in the page to start from. */
  | { type: 'screenshot'; at?: { x: number; y: number } }
  | { type: 'reader' }
  | { type: 'pip' }
  | { type: 'print' }
  | { type: 'savePdf' }
  | { type: 'downloads' }
  | { type: 'presets' }
  | { type: 'quit' }

const page = (path: string): Command => ({ type: 'openPage', url: `boogle://${path}` })

/** The commands behind the items of the "≡" menu. */
export const MENU: Record<MenuCommand, Command> = {
  newTab: { type: 'newTab' },
  newWindow: { type: 'newWindow' },
  newPrivateWindow: { type: 'newPrivateWindow' },
  history: page('history'),
  bookmarks: page('bookmarks'),
  downloads: { type: 'downloads' },
  presets: { type: 'presets' },
  extensions: page('extensions'),
  privacy: page('privacy'),
  burn: { type: 'burn' },
  screenshot: { type: 'screenshot' },
  zoomIn: { type: 'zoom', action: 'in' },
  zoomOut: { type: 'zoom', action: 'out' },
  zoomReset: { type: 'zoom', action: 'reset' },
  fullscreen: { type: 'fullscreen' },
  print: { type: 'print' },
  savePdf: { type: 'savePdf' },
  find: { type: 'find' },
  reader: { type: 'reader' },
  pip: { type: 'pip' },
  bookmarksBar: { type: 'bookmarksBar' },
  compact: { type: 'compact' },
  zen: { type: 'zen' },
  split: { type: 'split' },
  settings: page('settings'),
  about: page('settings/about'),
  quit: { type: 'quit' },
}

export interface KeyInput {
  type: string
  key: string
  control: boolean
  shift: boolean
  alt: boolean
  meta: boolean
}

export function shortcutFor(i: KeyInput): Command | null {
  if (i.type !== 'keyDown' || i.meta) return null
  const key = i.key.length === 1 ? i.key.toLowerCase() : i.key
  if (i.control && i.alt && !i.shift && key === 'r') return { type: 'reader' }
  if (i.control && i.alt && !i.shift && key === 'c') return { type: 'compact' }
  if (i.control && i.alt && !i.shift && key === 'z') return { type: 'zen' }
  if (i.control && i.alt && !i.shift && key === 's') return { type: 'split' }
  if (i.control && i.alt && !i.shift && key === 'p') return { type: 'presets' }
  if (i.control && i.alt && !i.shift && key === 'b') return { type: 'burn' }
  if (i.control && !i.alt) {
    if (key === 'p') return { type: i.shift ? 'pip' : 'print' }
    if (key === 't') return i.shift ? { type: 'reopenTab' } : { type: 'newTab' }
    if (key === 'w' || key === 'F4') return i.shift ? null : { type: 'closeTab' }
    if (key === 'Tab') return { type: i.shift ? 'prevTab' : 'nextTab' }
    if (key === 'PageDown' && !i.shift) return { type: 'nextTab' }
    if (key === 'PageUp' && !i.shift) return { type: 'prevTab' }
    if (key === 'l') return { type: 'focusOmnibox' }
    if (key === 'i' && i.shift) return { type: 'devtools' }
    if (key === 'q' && !i.shift) return { type: 'quit' }
    if (key === 'h' && !i.shift) return { type: 'openPage', url: 'boogle://history' }
    if (key === 's' && i.shift) return { type: 'screenshot' }
    if (key === 'd' && !i.shift) return { type: 'bookmark' }
    if (key === 'b' && i.shift) return { type: 'bookmarksBar' }
    if (key === 'o' && i.shift) return { type: 'openPage', url: 'boogle://bookmarks' }
    if (key === ',') return { type: 'openPage', url: 'boogle://settings' }
    if (key === 'f' && !i.shift) return { type: 'find' }
    if (key === 'j' && !i.shift) return { type: 'downloads' }
    if (key === 'n') return { type: i.shift ? 'newPrivateWindow' : 'newWindow' }
    if (key === 'Delete' && i.shift) return { type: 'openPage', url: 'boogle://privacy' }
    if (key === '=' || key === '+') return { type: 'zoom', action: 'in' }
    if (key === '-' || key === '_') return { type: 'zoom', action: 'out' }
    if (key === '0') return { type: 'zoom', action: 'reset' }
    if (key === 'r') return { type: 'nav', action: i.shift ? 'hardReload' : 'reload' }
    if (key === 'F5') return { type: 'nav', action: 'hardReload' }
    if (/^[1-9]$/.test(key) && !i.shift) return { type: 'gotoTab', n: Number(key) }
    return null
  }
  if (i.alt && !i.control && !i.shift) {
    if (key === 'ArrowLeft') return { type: 'nav', action: 'back' }
    if (key === 'ArrowRight') return { type: 'nav', action: 'forward' }
    if (key === 'd') return { type: 'focusOmnibox' }
    return null
  }
  if (!i.control && !i.alt) {
    if (key === 'F5') return { type: 'nav', action: 'reload' }
    if (key === 'F11') return { type: 'fullscreen' }
    if (key === 'F12') return { type: 'devtools' }
    if (key === 'F6') return { type: 'focusOmnibox' }
  }
  return null
}
