import { type Db, transaction } from './db'

export interface HistoryRow {
  url: string
  title: string
  visitedAt: number
  visits: number
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, '\\$&')

/** WHERE clause matching every word of `query` against the title or the URL. */
export function matchWords(query: string): { sql: string; params: string[] } {
  const words = query.trim().split(/\s+/).filter(Boolean).slice(0, 8)
  return {
    sql: words.length
      ? words.map(() => "(title LIKE ? ESCAPE '\\' OR url LIKE ? ESCAPE '\\')").join(' AND ')
      : '1',
    params: words.flatMap((w) => [`%${escapeLike(w)}%`, `%${escapeLike(w)}%`]),
  }
}

export class HistoryStore {
  constructor(
    private readonly db: Db,
    private readonly now: () => number = Date.now,
  ) {}

  add(url: string, title = ''): void {
    this.db
      .prepare('INSERT INTO visits (url, title, visited_at) VALUES (?, ?, ?)')
      .run(url, title, this.now())
  }

  /** Add another browser's visits, leaving out those that are here already. Returns how many were new. */
  import(visits: { url: string; title: string; at: number }[]): number {
    const put = this.db.prepare(
      `INSERT INTO visits (url, title, visited_at) SELECT ?, ?, ?
       WHERE NOT EXISTS (SELECT 1 FROM visits WHERE url = ? AND visited_at = ?)`,
    )
    let count = 0
    transaction(this.db, () => {
      for (const v of visits) count += Number(put.run(v.url, v.title, v.at, v.url, v.at).changes)
    })
    return count
  }

  setTitle(url: string, title: string): void {
    this.db
      .prepare('UPDATE visits SET title = ? WHERE url = ? AND title != ?')
      .run(title, url, title)
  }

  /** One row per URL, most recently visited first. */
  search(query = '', limit = 200): HistoryRow[] {
    const m = matchWords(query)
    // With a single MAX(), SQLite takes the bare `title` from the row holding that maximum.
    return this.db
      .prepare(
        `SELECT url, title, MAX(visited_at) AS visitedAt, COUNT(*) AS visits
         FROM visits WHERE ${m.sql} GROUP BY url ORDER BY visitedAt DESC LIMIT ?`,
      )
      .all(...m.params, limit) as unknown as HistoryRow[]
  }

  /** Ranked by frecency: each visit counts for more the more recent it is. */
  frequent(query = '', limit = 8): HistoryRow[] {
    const m = matchWords(query)
    const now = this.now()
    const day = 86_400_000
    return this.db
      .prepare(
        `SELECT url, title, MAX(visited_at) AS visitedAt, COUNT(*) AS visits
         FROM visits WHERE ${m.sql} GROUP BY url
         ORDER BY SUM(CASE
           WHEN visited_at > ? THEN 100
           WHEN visited_at > ? THEN 70
           WHEN visited_at > ? THEN 50
           WHEN visited_at > ? THEN 30
           ELSE 10 END) DESC, visitedAt DESC
         LIMIT ?`,
      )
      .all(
        ...m.params,
        now - 4 * day,
        now - 14 * day,
        now - 31 * day,
        now - 90 * day,
        limit,
      ) as unknown as HistoryRow[]
  }

  count(): number {
    return (this.db.prepare('SELECT COUNT(*) AS n FROM visits').get() as { n: number }).n
  }

  delete(url: string): void {
    this.db.prepare('DELETE FROM visits WHERE url = ?').run(url)
  }

  clearSince(since: number): void {
    this.db.prepare('DELETE FROM visits WHERE visited_at >= ?').run(since)
  }
}
