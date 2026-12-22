import type { Db } from '../profile/db'

export interface ExtensionRow {
  /** Folder of the unpacked extension. */
  path: string
  name: string
  enabled: boolean
}

/** Which extensions are installed. The extensions' own data is kept by Chromium. */
export class ExtensionStore {
  constructor(private readonly db: Db) {}

  all(): ExtensionRow[] {
    const rows = this.db
      .prepare('SELECT path, name, enabled FROM extensions ORDER BY name COLLATE NOCASE')
      .all() as { path: string; name: string; enabled: number }[]
    return rows.map((r) => ({ path: r.path, name: r.name, enabled: !!r.enabled }))
  }

  get(path: string): ExtensionRow | undefined {
    return this.all().find((r) => r.path === path)
  }

  put(row: ExtensionRow): void {
    this.db
      .prepare('INSERT OR REPLACE INTO extensions (path, name, enabled) VALUES (?, ?, ?)')
      .run(row.path, row.name, row.enabled ? 1 : 0)
  }

  remove(path: string): void {
    this.db.prepare('DELETE FROM extensions WHERE path = ?').run(path)
  }
}
