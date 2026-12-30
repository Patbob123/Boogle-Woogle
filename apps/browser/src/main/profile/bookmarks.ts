import { type Db, transaction } from './db'
import { matchWords } from './history'

export interface Bookmark {
  id: number
  /** null means the bookmarks bar itself. */
  parent: number | null
  title: string
  /** null for a folder. */
  url: string | null
}

/** A parsed import: folders have children, bookmarks have a url. */
export type ImportNode = { title: string; url: string } | { title: string; children: ImportNode[] }

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

function decode(s: string): string {
  return s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (whole, e: string) => {
    if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? whole
    const code = e[1]?.toLowerCase() === 'x' ? Number.parseInt(e.slice(2), 16) : Number(e.slice(1))
    return code <= 0x10ffff ? String.fromCodePoint(code) : whole
  })
}

/** Parses the Netscape bookmark file format that Chromium and Firefox both export. */
export function parseBookmarksHtml(html: string): ImportNode[] {
  const root: ImportNode[] = []
  const stack: ImportNode[][] = [root]
  let pending: ImportNode[] | null = null
  const token =
    /<h3\b[^>]*>([\s\S]*?)<\/h3>|<a\b[^>]*?\bhref="([^"]*)"[^>]*>([\s\S]*?)<\/a>|<dl\b[^>]*>|<\/dl>/gi
  for (const m of html.matchAll(token)) {
    const here = stack.at(-1) ?? root
    const tag = m[0].toLowerCase()
    if (m[1] !== undefined) {
      pending = []
      here.push({ title: decode(m[1]).trim(), children: pending })
    } else if (m[2] !== undefined) {
      const url = decode(m[2])
      // Skips javascript: bookmarklets, place: queries and the like.
      if (/^https?:\/\//i.test(url)) here.push({ title: decode(m[3] ?? '').trim() || url, url })
    } else if (tag === '</dl>') {
      if (stack.length > 1) stack.pop()
    } else {
      stack.push(pending ?? here)
      pending = null
    }
  }
  return root
}

export class BookmarkStore {
  constructor(
    private readonly db: Db,
    private readonly onChange: () => void = () => {},
  ) {}

  all(): Bookmark[] {
    return this.db
      .prepare('SELECT id, parent, title, url FROM bookmarks ORDER BY position, id')
      .all() as unknown as Bookmark[]
  }

  children(parent: number | null): Bookmark[] {
    return this.db
      .prepare(
        'SELECT id, parent, title, url FROM bookmarks WHERE parent IS ? ORDER BY position, id',
      )
      .all(parent) as unknown as Bookmark[]
  }

  get(id: number): Bookmark | undefined {
    return this.db.prepare('SELECT id, parent, title, url FROM bookmarks WHERE id = ?').get(id) as
      | Bookmark
      | undefined
  }

  /** The newest bookmark of a page. */
  find(url: string): Bookmark | undefined {
    return this.db
      .prepare(
        'SELECT id, parent, title, url FROM bookmarks WHERE url = ? ORDER BY id DESC LIMIT 1',
      )
      .get(url) as Bookmark | undefined
  }

  /** Every folder in tree order, except one and what is in it. */
  folders(except?: number): { id: number; title: string; depth: number }[] {
    const all = this.all().filter((b) => b.url === null && b.id !== except)
    const walk = (parent: number | null, depth: number): ReturnType<BookmarkStore['folders']> =>
      all
        .filter((b) => b.parent === parent)
        .flatMap((b) => [{ id: b.id, title: b.title, depth }, ...walk(b.id, depth + 1)])
    return walk(null, 0)
  }

  has(url: string): boolean {
    return !!this.db.prepare('SELECT 1 FROM bookmarks WHERE url = ? LIMIT 1').get(url)
  }

  search(query: string, limit = 8): Bookmark[] {
    const m = matchWords(query)
    return this.db
      .prepare(
        `SELECT id, parent, title, url FROM bookmarks WHERE url IS NOT NULL AND ${m.sql} LIMIT ?`,
      )
      .all(...m.params, limit) as unknown as Bookmark[]
  }

  add(title: string, url: string | null, parent: number | null = null): number {
    const id = this.insert(title, url, parent)
    this.onChange()
    return id
  }

  /** Put it on the bar, in front of another item there or at the end. */
  place(id: number, before: number | null): void {
    if (!this.get(id) || id === before) return
    const order = this.children(null)
      .map((b) => b.id)
      .filter((x) => x !== id)
    const at = before === null ? -1 : order.indexOf(before)
    order.splice(at < 0 ? order.length : at, 0, id)
    this.db.prepare('UPDATE bookmarks SET parent = NULL WHERE id = ?').run(id)
    const put = this.db.prepare('UPDATE bookmarks SET position = ? WHERE id = ?')
    for (const [i, x] of order.entries()) put.run(i, x)
    this.onChange()
  }

  update(id: number, patch: { title: string; url?: string; parent: number | null }): void {
    const node = this.get(id)
    if (!node) return
    if (patch.parent !== null) {
      const target = this.get(patch.parent)
      if (!target || target.url !== null) return
      // A folder can't move inside itself.
      for (
        let p: Bookmark | undefined = target;
        p;
        p = p.parent === null ? undefined : this.get(p.parent)
      ) {
        if (p.id === id) return
      }
    }
    const url = node.url === null ? null : (patch.url ?? node.url)
    this.db
      .prepare('UPDATE bookmarks SET title = ?, url = ?, parent = ? WHERE id = ?')
      .run(patch.title, url, patch.parent, id)
    // In a new place it goes to the end.
    if (patch.parent !== node.parent)
      this.db
        .prepare(
          'UPDATE bookmarks SET position = (SELECT MAX(position) + 1 FROM bookmarks) WHERE id = ?',
        )
        .run(id)
    this.onChange()
  }

  remove(id: number): void {
    this.db.prepare('DELETE FROM bookmarks WHERE id = ?').run(id)
    this.onChange()
  }

  /** Adds an imported tree inside a new folder. Returns how many bookmarks it held. */
  import(nodes: ImportNode[], folder = 'Imported'): number {
    let count = 0
    const walk = (list: ImportNode[], parent: number) => {
      for (const n of list) {
        if ('url' in n) {
          this.insert(n.title, n.url, parent)
          count++
        } else walk(n.children, this.insert(n.title, null, parent))
      }
    }
    transaction(this.db, () => walk(nodes, this.insert(folder, null, null)))
    this.onChange()
    return count
  }

  /**
   * Adds a tree to the bar. Folders that are there already get what they lack, and bookmarks that
   * are in the same place already are left out, so importing twice changes nothing.
   */
  merge(nodes: ImportNode[]): number {
    let count = 0
    const walk = (list: ImportNode[], parent: number | null) => {
      const here = this.children(parent)
      const urls = new Set(here.map((b) => b.url))
      for (const n of list) {
        if ('url' in n) {
          if (urls.has(n.url)) continue
          urls.add(n.url)
          this.insert(n.title, n.url, parent)
          count++
        } else {
          const known = here.find((b) => b.url === null && b.title === n.title)
          walk(n.children, known?.id ?? this.insert(n.title, null, parent))
        }
      }
    }
    transaction(this.db, () => walk(nodes, null))
    this.onChange()
    return count
  }

  private insert(title: string, url: string | null, parent: number | null): number {
    const r = this.db
      .prepare(
        `INSERT INTO bookmarks (title, url, parent, position)
         VALUES (?, ?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM bookmarks))`,
      )
      .run(title, url, parent)
    return Number(r.lastInsertRowid)
  }
}
