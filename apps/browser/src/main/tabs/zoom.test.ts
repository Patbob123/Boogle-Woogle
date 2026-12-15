import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { factorToLevel, levelToPercent, stepZoom, ZoomStore, zoomHost } from './zoom'

describe('stepZoom', () => {
  it('steps through the Chromium presets', () => {
    const up = stepZoom(0, 1)
    expect(levelToPercent(up)).toBe(110)
    expect(levelToPercent(stepZoom(up, 1))).toBe(125)
    expect(levelToPercent(stepZoom(0, -1))).toBe(90)
  })
  it('stops at the ends', () => {
    expect(levelToPercent(stepZoom(factorToLevel(5), 1))).toBe(500)
    expect(levelToPercent(stepZoom(factorToLevel(0.25), -1))).toBe(25)
  })
  it('snaps odd levels to the nearest preset before stepping', () => {
    expect(levelToPercent(stepZoom(0.4, 1))).toBe(125)
  })
})

describe('zoomHost', () => {
  it('only http(s) pages have a zoom host', () => {
    expect(zoomHost('https://a.com/x')).toBe('a.com')
    expect(zoomHost('boogle://newtab')).toBeNull()
    expect(zoomHost('nonsense')).toBeNull()
  })
})

describe('ZoomStore', () => {
  it('remembers levels across restarts and drops resets', () => {
    const dir = mkdtempSync(join(tmpdir(), 'zoom-'))
    try {
      const file = join(dir, 'sub', 'zoom.json')
      const a = new ZoomStore(file)
      a.set('a.com', 1.5)
      a.set('b.com', 2)
      a.set('b.com', 0)
      a.flush()
      const b = new ZoomStore(file)
      expect(b.get('a.com')).toBe(1.5)
      expect(b.get('b.com')).toBe(0)
      expect(b.get(null)).toBe(0)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
  it('survives a corrupt file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'zoom-'))
    try {
      const file = join(dir, 'zoom.json')
      new ZoomStore(file).flush()
      expect(new ZoomStore(file).get('x.com')).toBe(0)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
