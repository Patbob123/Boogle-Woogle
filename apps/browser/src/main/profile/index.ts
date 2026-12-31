import { join } from 'node:path'
import { AdblockStore } from '../net/adblock'
import { BlockStats } from '../net/block-stats'
import { PermissionStore } from '../net/permissions'
import { ZoomStore } from '../tabs/zoom'
import { BookmarkStore } from './bookmarks'
import { type Db, openDb } from './db'
import { FaviconStore } from './favicons'
import { HistoryStore } from './history'
import { LauncherStore } from './launcher'
import { PresetStore } from './presets'
import { SettingsStore } from './settings'
import { SiteCssStore } from './site-css'

/** Everything boogle remembers between runs, in one sqlite file. */
export interface Profile {
  db: Db
  history: HistoryStore
  favicons: FaviconStore
  bookmarks: BookmarkStore
  launcher: LauncherStore
  presets: PresetStore
  settings: SettingsStore
  zoom: ZoomStore
  permissions: PermissionStore
  adblock: AdblockStore
  blocked: BlockStats
  siteCss: SiteCssStore
}

/** `onChange` runs when something the chrome UI shows (settings, bookmarks) has changed. */
export function openProfile(dir: string, onChange: () => void): Profile {
  const db = openDb(join(dir, 'boogle.sqlite'))
  return {
    db,
    history: new HistoryStore(db),
    favicons: new FaviconStore(db),
    bookmarks: new BookmarkStore(db, onChange),
    launcher: new LauncherStore(db, onChange),
    presets: new PresetStore(db, onChange),
    settings: new SettingsStore(db, onChange),
    permissions: new PermissionStore(db),
    adblock: new AdblockStore(db),
    blocked: new BlockStats(db),
    siteCss: new SiteCssStore(db),
    zoom: new ZoomStore(db, join(dir, 'zoom.json')),
  }
}
