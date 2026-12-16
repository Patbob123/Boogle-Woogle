import { existsSync, readFileSync, rmSync } from 'node:fs'
import type { Db } from '../profile/db'

/** Chromium-style zoom steps. A zoom "level" is log base 1.2 of the factor, as Electron expects. */
const FACTORS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5]

export const levelToFactor = (level: number): number => 1.2 ** level
export const factorToLevel = (factor: number): number => Math.log(factor) / Math.log(1.2)
export const levelToPercent = (level: number): number => Math.round(levelToFactor(level) * 100)

/** The next zoom level up or down from `level`, snapped to the preset steps. */
export function stepZoom(level: number, dir: 1 | -1): number {
  const f = levelToFactor(level)
  let nearest = 0
  FACTORS.forEach((c, i) => {
    if (Math.abs(Math.log(c / f)) < Math.abs(Math.log((FACTORS[nearest] ?? 1) / f))) nearest = i
  })
  const next = Math.min(FACTORS.length - 1, Math.max(0, nearest + dir))
  return factorToLevel(FACTORS[next] ?? 1)
}

/** Zoom is remembered per site; only http(s) pages have one. */
export function zoomHost(url: string): string | null {
  try {
    const u = new URL(url)
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.hostname : null
  } catch {
    return null
  }
}

/** Per-site zoom levels (only sites that differ from 100%). Without a db they last until quit. */
export class ZoomStore {
  private levels = new Map<string, number>()

  constructor(
    private readonly db: Db | null,
    legacyFile?: string,
  ) {
    if (!db) return
    if (legacyFile) importLegacy(db, legacyFile)
    const rows = db.prepare('SELECT host, level FROM zoom').all() as {
      host: string
      level: number
    }[]
    for (const { host, level } of rows) this.levels.set(host, level)
  }

  get(host: string | null): number {
    return host ? (this.levels.get(host) ?? 0) : 0
  }

  set(host: string | null, level: number): void {
    if (!host) return
    if (Math.abs(level) < 0.01) {
      this.levels.delete(host)
      this.db?.prepare('DELETE FROM zoom WHERE host = ?').run(host)
    } else {
      this.levels.set(host, level)
      this.db?.prepare('INSERT OR REPLACE INTO zoom (host, level) VALUES (?, ?)').run(host, level)
    }
  }
}

/** Phase 1 kept zoom in a JSON file. Move it into the database once. */
function importLegacy(db: Db, file: string): void {
  if (!existsSync(file)) return
  try {
    const raw: unknown = JSON.parse(readFileSync(file, 'utf8'))
    if (raw && typeof raw === 'object') {
      const put = db.prepare('INSERT OR IGNORE INTO zoom (host, level) VALUES (?, ?)')
      for (const [host, level] of Object.entries(raw)) {
        if (typeof level === 'number' && Number.isFinite(level)) put.run(host, level)
      }
    }
    rmSync(file)
  } catch {
    // A corrupt file just means no remembered zoom.
  }
}
