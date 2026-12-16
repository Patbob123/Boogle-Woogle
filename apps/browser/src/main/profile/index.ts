import { join } from 'node:path'
import { ZoomStore } from '../tabs/zoom'
import { BookmarkStore } from './bookmarks'
import { type Db, openDb } from './db'
import { HistoryStore } from './history'
import { SettingsStore } from './settings'

/** Everything boogle remembers between runs, in one sqlite file. */
export interface Profile {
  db: Db
  history: HistoryStore
  bookmarks: BookmarkStore
  settings: SettingsStore
  zoom: ZoomStore
}

/** `onChange` runs when something the chrome UI shows (settings, bookmarks) has changed. */
export function openProfile(dir: string, onChange: () => void): Profile {
  const db = openDb(join(dir, 'boogle.sqlite'))
  return {
    db,
    history: new HistoryStore(db),
    bookmarks: new BookmarkStore(db, onChange),
    settings: new SettingsStore(db, onChange),
    zoom: new ZoomStore(db, join(dir, 'zoom.json')),
  }
}
