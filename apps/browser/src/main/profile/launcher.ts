import { type Db, transaction } from './db'

export interface Launch {
  id: number
  title: string
  url: string
  /** Its own copy: clearing the history forgets the icons of visited sites. */
  icon: string | null
}

/** More than this wouldn't leave room for tabs. */
export const MAX_LAUNCHERS = 24

/** The favourite sites at the top of Zen Mode's sidebar. Not bookmarks: they open or go to one tab. */
export class LauncherStore {
  constructor(
    private readonly db: Db,
    private readonly onChange: () => void = () => {},
  ) {}

  all(): Launch[] {
    return this.db
      .prepare('SELECT id, title, url, icon FROM launcher ORDER BY position, id')
      .all() as unknown as Launch[]
  }

  get(id: number): Launch | undefined {
    return this.all().find((l) => l.id === id)
  }

  add(title: string, url: string, icon: string | null = null, before: number | null = null): void {
    const all = this.all()
    if (all.length >= MAX_LAUNCHERS || all.some((l) => l.url === url)) return
    const { lastInsertRowid } = this.db
      .prepare(
        'INSERT INTO launcher (title, url, icon, position) SELECT ?, ?, ?, COALESCE(MAX(position), 0) + 1 FROM launcher',
      )
      .run(title, url, icon)
    if (before === null) this.onChange()
    else this.place(Number(lastInsertRowid), before)
  }

  /** Put it in front of another one, or at the end. */
  place(id: number, before: number | null): void {
    const ids = this.all().map((l) => l.id)
    if (!ids.includes(id) || id === before) return
    const rest = ids.filter((x) => x !== id)
    const at = before === null ? -1 : rest.indexOf(before)
    rest.splice(at < 0 ? rest.length : at, 0, id)
    const put = this.db.prepare('UPDATE launcher SET position = ? WHERE id = ?')
    transaction(this.db, () => {
      rest.forEach((x, i) => {
        put.run(i + 1, x)
      })
    })
    this.onChange()
  }

  remove(id: number): void {
    this.db.prepare('DELETE FROM launcher WHERE id = ?').run(id)
    this.onChange()
  }
}
