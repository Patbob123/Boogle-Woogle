import { readFileSync, watch } from 'node:fs'
import { basename, dirname } from 'node:path'
import type { ThemeMode } from '@boogle/protocol'

/** The colours everything boogle draws is made of. All are #rrggbb. */
export interface Theme {
  dark: boolean
  /** Solid areas: menus and internal pages. */
  background: string
  /** The window itself, which may be see-through. */
  tint: string
  /** A step away from the background. */
  raised: string
  text: string
  accent: string
  warn: string
  danger: string
}

export const DARK: Theme = {
  dark: true,
  background: '#120c1c',
  tint: '#180f26',
  raised: '#2a1840',
  text: '#e8d9f0',
  accent: '#ff6ec7',
  warn: '#ffc86b',
  danger: '#ff7aa8',
}

export const LIGHT: Theme = {
  dark: false,
  background: '#faf6fc',
  tint: '#efe5f5',
  raised: '#e2d2ec',
  text: '#2b1b38',
  accent: '#b8267f',
  warn: '#a86200',
  danger: '#c2184f',
}

const HEX = /^#[0-9a-f]{6}$/i

const channels = (hex: string) => [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16))

/** `share` of `b` in `a`, from 0 to 1. */
export function mix(a: string, b: string, share: number): string {
  const to = channels(b)
  return `#${channels(a)
    .map((v, i) => Math.round(v + ((to[i] ?? v) - v) * share))
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('')}`
}

function brightness(hex: string): number {
  const [r = 0, g = 0, b = 0] = channels(hex)
  return 0.299 * r + 0.587 * g + 0.114 * b
}

/**
 * Reads the user's central theme file: `name=#rrggbb` lines, as a shell would source them.
 * null without the three colours a theme can't do without. Anything that isn't a plain hex colour
 * is ignored, so nothing from the file can end up as other CSS.
 */
export function parseThemeConf(text: string): Theme | null {
  const colours = new Map<string, string>()
  for (const line of text.split('\n')) {
    const [, name, value] = /^\s*(\w+)=["']?([^"'\s]+)["']?\s*(?:#.*)?$/.exec(line) ?? []
    if (name && value && HEX.test(value)) colours.set(name, value.toLowerCase())
  }
  const background = colours.get('background')
  const text_ = colours.get('foreground')
  const accent = colours.get('accent')
  if (!background || !text_ || !accent) return null
  const dark = brightness(background) < brightness(text_)
  const base = dark ? DARK : LIGHT
  const raised = colours.get('surface') ?? mix(background, text_, 0.12)
  return {
    dark,
    background,
    tint: mix(background, raised, 0.4),
    raised,
    text: text_,
    accent,
    warn: colours.get('color3') ?? base.warn,
    danger: colours.get('color9') ?? base.danger,
  }
}

/** The CSS variables that carry the theme, for the chrome UI and the internal pages alike. */
export function themeVars(t: Theme): Record<string, string> {
  return {
    '--scheme': t.dark ? 'dark' : 'light',
    '--tint-solid': t.background,
    '--tint-base': t.tint,
    '--raised': t.raised,
    '--text': t.text,
    '--accent': t.accent,
    '--warn': t.warn,
    '--danger': t.danger,
  }
}

/** The same as a style sheet. `override` makes it win over the one a page was served with. */
export function themeCss(t: Theme, override = false): string {
  const end = override ? ' !important' : ''
  const all = { 'color-scheme': t.dark ? 'dark' : 'light', ...themeVars(t) }
  return `:root{${Object.entries(all)
    .map(([k, v]) => `${k}:${v}${end}`)
    .join(';')}}`
}

export interface ThemeSourceOptions {
  /** The central theme file; it may not exist. */
  file: string
  mode: () => ThemeMode
  systemIsDark: () => boolean
  onChange: () => void
}

/** The theme in use. Follows the settings, the theme file and the system. */
export class ThemeSource {
  private theme: Theme
  private timer: NodeJS.Timeout | null = null

  constructor(private readonly o: ThemeSourceOptions) {
    this.theme = this.resolve()
    try {
      // The folder, not the file: editors save by putting a new file in its place.
      const watcher = watch(dirname(o.file), (_event, name) => {
        if (name !== null && name !== basename(o.file)) return
        if (this.timer) clearTimeout(this.timer)
        this.timer = setTimeout(() => this.refresh(), 100)
      })
      watcher.on('error', () => watcher.close())
    } catch {
      // No such folder, so no theme file to follow.
    }
  }

  get(): Theme {
    return this.theme
  }

  refresh(): void {
    const next = this.resolve()
    if (JSON.stringify(next) === JSON.stringify(this.theme)) return
    this.theme = next
    this.o.onChange()
  }

  private resolve(): Theme {
    switch (this.o.mode()) {
      case 'dark':
        return DARK
      case 'light':
        return LIGHT
      case 'system':
        return this.o.systemIsDark() ? DARK : LIGHT
      case 'desktop':
        try {
          return parseThemeConf(readFileSync(this.o.file, 'utf8')) ?? DARK
        } catch {
          return DARK
        }
    }
  }
}
