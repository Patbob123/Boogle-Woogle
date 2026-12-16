import { join } from 'node:path'
import type { Settings } from '@boogle/protocol'
import { ZoomStore } from '../tabs/zoom'
import { type Db, openDb } from './db'
import { HistoryStore } from './history'
import { SettingsStore } from './settings'

/** Everything boogle remembers between runs, in one sqlite file. */
export interface Profile {
  db: Db
  history: HistoryStore
  settings: SettingsStore
  zoom: ZoomStore
}

export function openProfile(dir: string, onSettings: (s: Settings) => void): Profile {
  const db = openDb(join(dir, 'boogle.sqlite'))
  return {
    db,
    history: new HistoryStore(db),
    settings: new SettingsStore(db, onSettings),
    zoom: new ZoomStore(db, join(dir, 'zoom.json')),
  }
}
