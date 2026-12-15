import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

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

/** Per-site zoom levels, kept in a small JSON file (only sites that differ from 100%). */
export class ZoomStore {
  private levels = new Map<string, number>()
  private timer: NodeJS.Timeout | null = null

  constructor(private readonly file: string) {
    try {
      if (existsSync(file)) {
        const raw: unknown = JSON.parse(readFileSync(file, 'utf8'))
        if (raw && typeof raw === 'object') {
          for (const [host, level] of Object.entries(raw)) {
            if (typeof level === 'number' && Number.isFinite(level)) this.levels.set(host, level)
          }
        }
      }
    } catch {
      // A corrupt file just means no remembered zoom.
    }
  }

  get(host: string | null): number {
    return host ? (this.levels.get(host) ?? 0) : 0
  }

  set(host: string | null, level: number): void {
    if (!host) return
    if (Math.abs(level) < 0.01) this.levels.delete(host)
    else this.levels.set(host, level)
    if (!this.timer) this.timer = setTimeout(() => this.flush(), 500)
  }

  /** Write now (atomically). Called on a short timer and at quit. */
  flush(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      const tmp = `${this.file}.tmp`
      writeFileSync(tmp, JSON.stringify(Object.fromEntries(this.levels)))
      renameSync(tmp, this.file)
    } catch {
      // Not being able to remember zoom must never break browsing.
    }
  }
}
