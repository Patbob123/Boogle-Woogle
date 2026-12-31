import { DatabaseSync } from 'node:sqlite'

export type Db = DatabaseSync

/** One entry per schema version. Only ever append; never edit a released migration. */
const MIGRATIONS = [
  `
  CREATE TABLE visits (
    id INTEGER PRIMARY KEY,
    url TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    visited_at INTEGER NOT NULL
  );
  CREATE INDEX visits_url ON visits(url);
  CREATE INDEX visits_time ON visits(visited_at);
  CREATE TABLE bookmarks (
    id INTEGER PRIMARY KEY,
    parent INTEGER REFERENCES bookmarks(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    url TEXT
  );
  CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  CREATE TABLE zoom (host TEXT PRIMARY KEY, level REAL NOT NULL);
  CREATE TABLE permissions (
    origin TEXT NOT NULL,
    permission TEXT NOT NULL,
    allow INTEGER NOT NULL,
    PRIMARY KEY (origin, permission)
  );
  `,
  `CREATE TABLE session (id INTEGER PRIMARY KEY CHECK (id = 1), value TEXT NOT NULL);`,
  `CREATE TABLE adblock_off (host TEXT PRIMARY KEY);`,
  `CREATE TABLE extensions (path TEXT PRIMARY KEY, name TEXT NOT NULL, enabled INTEGER NOT NULL);`,
  `ALTER TABLE extensions ADD COLUMN store_id TEXT; ALTER TABLE extensions ADD COLUMN next_path TEXT;`,
  `CREATE TABLE blocked (day TEXT PRIMARY KEY, count INTEGER NOT NULL);`,
  `CREATE TABLE favicons (host TEXT PRIMARY KEY, icon TEXT NOT NULL, saved_at INTEGER NOT NULL);`,
  // Bookmarks can be put in order; and the bar now shows unless it is turned off from here on.
  `ALTER TABLE bookmarks ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
   UPDATE bookmarks SET position = id;
   DELETE FROM settings WHERE key = 'showBookmarksBar';`,
  `CREATE TABLE site_css (host TEXT PRIMARY KEY, css TEXT NOT NULL);`,
  `CREATE TABLE launcher (id INTEGER PRIMARY KEY, title TEXT NOT NULL, url TEXT NOT NULL UNIQUE, icon TEXT, position INTEGER NOT NULL);`,
  `CREATE TABLE presets (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, content TEXT NOT NULL);`,
]

export function openDb(file: string): Db {
  const db = new DatabaseSync(file)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;')
  const { user_version } = db.prepare('PRAGMA user_version').get() as { user_version: number }
  for (let v = user_version; v < MIGRATIONS.length; v++) {
    db.exec(`BEGIN; ${MIGRATIONS[v]}; PRAGMA user_version = ${v + 1}; COMMIT;`)
  }
  return db
}

/** All of it or, if something goes wrong, none. */
export function transaction(db: Db, run: () => void): void {
  db.exec('BEGIN')
  try {
    run()
    db.exec('COMMIT')
  } catch (e) {
    db.exec('ROLLBACK')
    throw e
  }
}

/** Deleted rows stay in the file until something else needs the room. This removes them for good. */
export function shred(db: Db): void {
  db.exec('VACUUM; PRAGMA wal_checkpoint(TRUNCATE);')
}
