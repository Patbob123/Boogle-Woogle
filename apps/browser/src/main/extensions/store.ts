import type { Db } from '../profile/db'

export interface ExtensionRow {
  /** Folder the extension runs from. */
  path: string
  name: string
  enabled: boolean
  /** Its ID in the Chrome Web Store; null when it was added from a folder. */
  storeId: string | null
  /** Folder of a downloaded update that hasn't been put in place yet. */
  nextPath: string | null
}

/** Which extensions are installed. The extensions' own data is kept by Chromium. */
export class ExtensionStore {
  constructor(private readonly db: Db) {}

  all(): ExtensionRow[] {
    const rows = this.db
      .prepare(
        'SELECT path, name, enabled, store_id, next_path FROM extensions ORDER BY name COLLATE NOCASE',
      )
      .all() as {
      path: string
      name: string
      enabled: number
      store_id: string | null
      next_path: string | null
    }[]
    return rows.map((r) => ({
      path: r.path,
      name: r.name,
      enabled: !!r.enabled,
      storeId: r.store_id,
      nextPath: r.next_path,
    }))
  }

  get(path: string): ExtensionRow | undefined {
    return this.all().find((r) => r.path === path)
  }

  fromStore(id: string): ExtensionRow | undefined {
    return this.all().find((r) => r.storeId === id)
  }

  put(row: ExtensionRow): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO extensions (path, name, enabled, store_id, next_path)
        VALUES (?, ?, ?, ?, ?)`,
      )
      .run(row.path, row.name, row.enabled ? 1 : 0, row.storeId, row.nextPath)
  }

  /** Put the downloaded update in place of the version that was used so far. */
  promote(row: ExtensionRow): ExtensionRow {
    if (!row.nextPath) return row
    this.db
      .prepare('UPDATE extensions SET path = next_path, next_path = NULL WHERE path = ?')
      .run(row.path)
    return { ...row, path: row.nextPath, nextPath: null }
  }

  remove(path: string): void {
    this.db.prepare('DELETE FROM extensions WHERE path = ?').run(path)
  }
}
