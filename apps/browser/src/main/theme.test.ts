import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ThemeMode } from '@boogle/protocol'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DARK, LIGHT, mix, parseThemeConf, ThemeSource, themeCss } from './theme'

const CONF = `# Master theme
background=#0b0812
foreground="#E8D9F0"
surface=#2a1b3d
accent=#ff6ec7 # pink
color3='#ffc86b'
color9=#ff7aa8
rofi_alpha=f2
wallpaper=/home/x/a.png
font_family="JetBrainsMono Nerd Font"
`

describe('theme file', () => {
  it('reads the colours, quoted or not', () => {
    expect(parseThemeConf(CONF)).toEqual({
      dark: true,
      background: '#0b0812',
      tint: mix('#0b0812', '#2a1b3d', 0.4),
      raised: '#2a1b3d',
      text: '#e8d9f0',
      accent: '#ff6ec7',
      warn: '#ffc86b',
      danger: '#ff7aa8',
    })
  })
  it('sees that a theme is light, and fills in what is missing', () => {
    const t = parseThemeConf('background=#ffffff\nforeground=#000000\naccent=#0000ff')
    expect(t).toMatchObject({ dark: false, warn: LIGHT.warn, raised: '#e0e0e0' })
  })
  it('is nothing without the main colours, or when they are not plain colours', () => {
    expect(parseThemeConf('')).toBeNull()
    expect(parseThemeConf(CONF.replace('#ff6ec7', 'red;}body{display:none'))).toBeNull()
    expect(parseThemeConf(CONF.replace('#ff6ec7', '#fff'))).toBeNull()
  })
})

it('writes style sheets', () => {
  expect(themeCss(DARK)).toContain('--accent:#ff6ec7;')
  expect(themeCss(LIGHT, true)).toContain('color-scheme:light !important;')
})

describe('ThemeSource', () => {
  const home = mkdtempSync(join(tmpdir(), 'boogle-theme-'))
  afterEach(() => rmSync(home, { recursive: true, force: true }))

  it('follows the setting and the file', async () => {
    mkdirSync(home, { recursive: true })
    const file = join(home, 'theme.conf')
    writeFileSync(file, CONF)
    let mode: ThemeMode = 'desktop'
    const onChange = vi.fn()
    const source = new ThemeSource({ file, mode: () => mode, systemIsDark: () => false, onChange })
    expect(source.get().background).toBe('#0b0812')

    // Saved the way editors do it.
    writeFileSync(`${file}~`, CONF.replace('#ff6ec7', '#00ff00'))
    renameSync(`${file}~`, file)
    await vi.waitFor(() => expect(source.get().accent).toBe('#00ff00'))
    expect(onChange).toHaveBeenCalledTimes(1)

    source.refresh()
    expect(onChange).toHaveBeenCalledTimes(1)
    mode = 'system'
    source.refresh()
    expect(source.get()).toBe(LIGHT)
    mode = 'dark'
    source.refresh()
    expect(source.get()).toBe(DARK)
  })

  it('is dark without a file or its folder', () => {
    const file = join(home, 'missing', 'theme.conf')
    const o = { file, mode: () => 'desktop' as const, systemIsDark: () => false, onChange() {} }
    expect(new ThemeSource(o).get()).toBe(DARK)
  })
})
