import type { Db } from './db'

/** "www." is the same site; anything but http(s) is none. */
export function siteHost(url: string): string | null {
  const u = URL.parse(url)
  return u && /^https?:$/.test(u.protocol) ? u.hostname.replace(/^www\./, '') : null
}

/** The user's own CSS, per site. */
export class SiteCssStore {
  private readonly css: Map<string, string>

  constructor(private readonly db: Db) {
    const rows = db.prepare('SELECT host, css FROM site_css').all() as {
      host: string
      css: string
    }[]
    this.css = new Map(rows.map((r) => [r.host, r.css]))
  }

  get(url: string): string {
    return this.css.get(siteHost(url) ?? '') ?? ''
  }

  set(url: string, css: string): void {
    const host = siteHost(url)
    if (!host) return
    if (css.trim()) {
      this.css.set(host, css)
      this.db.prepare('INSERT OR REPLACE INTO site_css (host, css) VALUES (?, ?)').run(host, css)
    } else {
      this.css.delete(host)
      this.db.prepare('DELETE FROM site_css WHERE host = ?').run(host)
    }
  }
}
