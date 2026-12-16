import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { openDb } from '../profile/db'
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
  it('remembers levels and drops resets', () => {
    const db = openDb(':memory:')
    const a = new ZoomStore(db)
    a.set('a.com', 1.5)
    a.set('b.com', 2)
    a.set('b.com', 0)
    const b = new ZoomStore(db)
    expect(b.get('a.com')).toBe(1.5)
    expect(b.get('b.com')).toBe(0)
    expect(b.get(null)).toBe(0)
  })
  it('imports the phase 1 JSON file once', () => {
    const dir = mkdtempSync(join(tmpdir(), 'zoom-'))
    try {
      const file = join(dir, 'zoom.json')
      writeFileSync(file, JSON.stringify({ 'a.com': 2 }))
      expect(new ZoomStore(openDb(':memory:'), file).get('a.com')).toBe(2)
      expect(existsSync(file)).toBe(false)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
  it('survives a corrupt JSON file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'zoom-'))
    try {
      const file = join(dir, 'zoom.json')
      writeFileSync(file, '{nope')
      expect(new ZoomStore(openDb(':memory:'), file).get('x.com')).toBe(0)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
