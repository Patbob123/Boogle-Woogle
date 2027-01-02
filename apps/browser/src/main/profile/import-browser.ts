import { copyFile, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Settings } from '@boogle/protocol'
import type { Profile } from '.'
import type { ImportNode } from './bookmarks'

/** Browsers built on Chromium, which all keep their profiles the same way. */
const BROWSERS = [
  {
    name: 'Brave',
    dir: 'BraveSoftware/Brave-Browser',
    windows: 'BraveSoftware/Brave-Browser',
    flatpak: 'com.brave.Browser',
  },
  {
    name: 'Google Chrome',
    dir: 'google-chrome',
    windows: 'Google/Chrome',
    flatpak: 'com.google.Chrome',
  },
  { name: 'Chromium', dir: 'chromium', windows: 'Chromium', flatpak: 'org.chromium.Chromium' },
  {
    name: 'Microsoft Edge',
    dir: 'microsoft-edge',
    windows: 'Microsoft/Edge',
    flatpak: 'com.microsoft.Edge',
  },
  { name: 'Vivaldi', dir: 'vivaldi', windows: 'Vivaldi', flatpak: 'com.vivaldi.Vivaldi' },
]

const MAX_VISITS = 50_000
const MAX_ICON = 100_000
/** Between 1601, where Chromium's clock starts, and 1970. In milliseconds. */
const EPOCH = 11_644_473_600_000

export interface ImportSource {
  id: string
  label: string
  path: string
}

export interface ImportResult {
  from: string
  bookmarks: number | null
  visits: number | null
  /** What was taken over from the other browser's settings, in words. */
  settings: string[]
  /** Web Store extensions it has and boogle doesn't. */
  extensions: { id: string; name: string }[]
  /** Parts that could not be read. */
  failed: string[]
}

type Json = Record<string, unknown>
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v)
const dig = (v: unknown, ...path: string[]): unknown =>
  path.reduce<unknown>((o, k) => (isObject(o) ? o[k] : undefined), v)
const readJson = async (file: string): Promise<unknown> => JSON.parse(await readFile(file, 'utf8'))

/** Every profile of every browser we can import from. `localAppData`: where they are on Windows. */
export async function importSources(
  configDir: string,
  home: string,
  localAppData?: string,
): Promise<ImportSource[]> {
  const found: ImportSource[] = []
  for (const b of BROWSERS) {
    const roots = localAppData
      ? [join(localAppData, b.windows, 'User Data')]
      : [join(configDir, b.dir), join(home, '.var/app', b.flatpak, 'config', b.dir)]
    for (const root of roots) {
      const state = await readJson(join(root, 'Local State')).catch(() => null)
      const profiles = dig(state, 'profile', 'info_cache')
      if (!isObject(profiles)) continue
      const all = Object.entries(profiles).filter(([dir]) => /^[\w -]+$/.test(dir))
      for (const [dir, info] of all) {
        const name = dig(info, 'name')
        const label =
          all.length > 1 ? `${b.name} (${typeof name === 'string' ? name : dir})` : b.name
        const path = join(root, dir)
        found.push({ id: path, label, path })
      }
    }
  }
  return found
}

/** Chromium's `Bookmarks` file. What is on the bar comes first; the rest goes into folders. */
export function parseBookmarks(json: unknown): ImportNode[] {
  const nodes = (list: unknown): ImportNode[] =>
    (Array.isArray(list) ? list : []).flatMap((n: unknown): ImportNode[] => {
      if (!isObject(n)) return []
      const title = typeof n.name === 'string' ? n.name : ''
      if (n.type === 'folder') return [{ title: title || 'Folder', children: nodes(n.children) }]
      // Skips bookmarklets and the browser's own pages.
      if (typeof n.url !== 'string' || !/^https?:\/\//i.test(n.url)) return []
      return [{ title, url: n.url }]
    })
  const root = (name: string) => nodes(dig(json, 'roots', name, 'children'))
  const folder = (title: string, children: ImportNode[]) =>
    children.length ? [{ title, children }] : []
  return [
    ...root('bookmark_bar'),
    ...folder('Other bookmarks', root('other')),
    ...folder('Mobile bookmarks', root('synced')),
  ]
}

const ENGINES: [RegExp, Settings['searchEngine'], string][] = [
  [/^(\{google:baseURL\}|https:\/\/www\.google\.)/, 'google', 'Google'],
  [/^https:\/\/([\w-]+\.)?duckduckgo\.com\//, 'duckduckgo', 'DuckDuckGo'],
  [/^https:\/\/search\.brave\.com\//, 'brave', 'Brave Search'],
  [/^https:\/\/www\.startpage\.com\//, 'startpage', 'Startpage'],
  [/^https:\/\/www\.bing\.com\//, 'bing', 'Bing'],
]

/** The settings boogle has too. Chromium leaves out those that were never changed, and so do we. */
export function parsePreferences(json: unknown): {
  settings: Partial<Settings>
  words: string[]
  zoom: [host: string, level: number][]
} {
  const settings: Partial<Settings> = {}
  const words: string[] = []
  const url = dig(json, 'default_search_provider_data', 'template_url_data', 'url')
  const engine = typeof url === 'string' ? ENGINES.find(([re]) => re.test(url)) : undefined
  if (engine) {
    settings.searchEngine = engine[1]
    words.push(`search engine: ${engine[2]}`)
  }
  const suggest = dig(json, 'search', 'suggest_enabled')
  if (typeof suggest === 'boolean') {
    settings.searchSuggestions = suggest
    words.push(`search suggestions: ${suggest ? 'on' : 'off'}`)
  }
  const bar = dig(json, 'bookmark_bar', 'show_on_all_tabs')
  if (typeof bar === 'boolean') {
    settings.showBookmarksBar = bar
    words.push(`bookmarks bar: ${bar ? 'shown' : 'hidden'}`)
  }
  const startup = dig(json, 'session', 'restore_on_startup')
  if (startup === 1 || startup === 5) {
    settings.restoreSession = startup === 1
    words.push(`on startup: ${startup === 1 ? 'continue where you left off' : 'new tab page'}`)
  }
  const zoom: [string, number][] = []
  const partitions = dig(json, 'partition', 'per_host_zoom_levels')
  for (const hosts of isObject(partitions) ? Object.values(partitions) : [])
    for (const [host, v] of isObject(hosts) ? Object.entries(hosts) : []) {
      const level = dig(v, 'zoom_level')
      if (typeof level === 'number' && Math.abs(level) <= 9 && /^[\w.-]+$/.test(host))
        zoom.push([host, level])
    }
  if (zoom.length) words.push(`zoom of ${zoom.length} ${zoom.length === 1 ? 'site' : 'sites'}`)
  return { settings, words, zoom }
}

/** Read one of the browser's databases. From a copy, since a running browser keeps them locked. */
async function withCopy<T>(
  file: string,
  scratch: string,
  read: (db: DatabaseSync) => T,
): Promise<T> {
  const dir = await mkdtemp(join(scratch, 'import-'))
  try {
    const copy = join(dir, 'db')
    await copyFile(file, copy)
    // An unfinished write, if there is one: sqlite needs it to make sense of the copy.
    for (const end of ['-journal', '-wal']) await copyFile(file + end, copy + end).catch(() => {})
    const db = new DatabaseSync(copy)
    try {
      return read(db)
    } finally {
      db.close()
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

function visitsIn(db: DatabaseSync): { url: string; title: string; at: number }[] {
  // Core types 3 and 4 are frames inside a page, not pages.
  const rows = db
    .prepare(
      `SELECT u.url, u.title, v.visit_time / 1000 AS at FROM visits v JOIN urls u ON u.id = v.url
       WHERE u.hidden = 0 AND (u.url LIKE 'http://%' OR u.url LIKE 'https://%')
         AND (v.transition & 255) NOT IN (3, 4)
       ORDER BY v.visit_time DESC LIMIT ?`,
    )
    .all(MAX_VISITS) as { url: string; title: string | null; at: number }[]
  return rows
    .map((r) => ({ url: r.url, title: r.title ?? '', at: r.at - EPOCH }))
    .filter((r) => r.at > 0)
}

/** The icons of these sites, as data: URLs by host. */
function iconsIn(db: DatabaseSync, urls: string[]): Map<string, string> {
  const icons = new Map<string, string>()
  const find = db.prepare(
    `SELECT b.image_data AS image FROM icon_mapping m JOIN favicon_bitmaps b ON b.icon_id = m.icon_id
     WHERE m.page_url >= ? AND m.page_url < ? AND b.width BETWEEN 16 AND 64 AND length(b.image_data) BETWEEN 1 AND ?
     ORDER BY b.width DESC LIMIT 1`,
  )
  for (const url of urls) {
    const origin = URL.parse(url)?.origin
    if (!origin || icons.has(origin)) continue
    // Every address that starts with the origin and a slash: "0" comes right after "/".
    const row = find.get(`${origin}/`, `${origin}0`, MAX_ICON) as { image: Uint8Array } | undefined
    if (row) icons.set(origin, `data:image/png;base64,${Buffer.from(row.image).toString('base64')}`)
  }
  return icons
}

const urlsOf = (nodes: ImportNode[]): string[] =>
  nodes.flatMap((n) => ('url' in n ? [n.url] : urlsOf(n.children)))

export interface ImportOptions {
  bookmarks: boolean
  history: boolean
  settings: boolean
  /** Where copies of databases may be put for a moment. */
  scratch: string
  hasExtension: (id: string) => boolean
  extensionName: (folder: string) => Promise<string | null>
}

/** Take over what was asked for. Each part stands alone, so one that can't be read stops no other. */
export async function importBrowser(
  source: ImportSource,
  profile: Pick<Profile, 'bookmarks' | 'history' | 'favicons' | 'settings' | 'zoom'>,
  o: ImportOptions,
): Promise<ImportResult> {
  const result: ImportResult = {
    from: source.label,
    bookmarks: null,
    visits: null,
    settings: [],
    extensions: [],
    failed: [],
  }
  const part = async (name: string, run: () => Promise<void>) => {
    try {
      await run()
    } catch (e) {
      // A browser that never had any has no file for it.
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return
      console.warn(`Import of ${name} failed:`, e instanceof Error ? e.message : e)
      result.failed.push(name)
    }
  }
  const at = (name: string) => join(source.path, name)

  if (o.bookmarks) {
    await part('bookmarks', async () => {
      const nodes = parseBookmarks(await readJson(at('Bookmarks')))
      // The icons first, so that the bar has them when it is drawn.
      const urls = urlsOf(nodes).filter((u) => !profile.favicons.get(u))
      const icons = await withCopy(at('Favicons'), o.scratch, (db) => iconsIn(db, urls)).catch(
        () => new Map<string, string>(),
      )
      for (const [origin, icon] of icons) profile.favicons.set(origin, icon)
      result.bookmarks = profile.bookmarks.merge(nodes)
    })
  }
  if (o.history) {
    await part('history', async () => {
      const visits = await withCopy(at('History'), o.scratch, visitsIn)
      result.visits = profile.history.import(visits)
    })
  }
  if (o.settings) {
    await part('settings', async () => {
      const { settings, words, zoom } = parsePreferences(await readJson(at('Preferences')))
      for (const [host, level] of zoom) profile.zoom.set(host, level)
      profile.settings.update(settings)
      result.settings = words
    })
  }
  await part('extensions', async () => {
    for (const id of await readdir(at('Extensions'))) {
      if (!/^[a-p]{32}$/.test(id) || o.hasExtension(id)) continue
      const version = (await readdir(join(at('Extensions'), id))).at(-1)
      const name = version && (await o.extensionName(join(at('Extensions'), id, version)))
      if (name) result.extensions.push({ id, name })
    }
  })
  return result
}
