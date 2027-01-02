import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { MemoryAction, type MemoryInfo, PageAction, settingPatch } from '@boogle/protocol'
import { app, dialog, protocol, type Session, safeStorage } from 'electron'
import { defaultBrowser, makeDefaultBrowser } from './default-browser'
import { openDefaultApps, windowsDefaultBrowser } from './default-browser-windows'
import { errorPageHtml, parseErrorUrl } from './error-page'
import type { ExtensionHost } from './extensions/host'
import { readManifest } from './extensions/manifest'
import type { EngineState } from './net/engine-update'
import { originOf } from './net/permissions'
import { newTabCsp, newTabHtml } from './pages/newtab'
import { bookmarksHtml, extensionsHtml, historyHtml, privacyHtml } from './pages/render'
import { type CookieKey, SETTINGS_CSP, settingsHtml } from './pages/settings'
import { isWindows, seeThrough } from './platform'
import type { Profile } from './profile'
import { parseBookmarksHtml } from './profile/bookmarks'
import { type ImportResult, importBrowser, importSources } from './profile/import-browser'
import { clearData, cookieSites, removeSite } from './profile/site-data'
import { readerCsp, readerHtml } from './reader/page'
import type { ArticleStore } from './reader/reader'
import { type Theme, themeCss } from './theme'
import { SEARCH_ENGINES } from './url'

/** Must run before the app is ready. */
export function registerInternalScheme(): void {
  protocol.registerSchemesAsPrivileged([
    // Fetch is for the memory card. Only boogle's own pages can read what they get, and what changes
    // anything needs the token.
    { scheme: 'boogle', privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ])
}

const ERROR_CSP = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'"
const PAGE_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"

// The internal pages have no preload and no IPC. They change things by posting forms back here,
// and this per-launch secret (which only our own pages ever contain) is what authorises a post.
const token = randomBytes(32).toString('hex')

/** How the cookies on disk are protected. Only the packaged browser has their encryption switched on. */
function cookieKey(): CookieKey {
  if (!app.isPackaged) return 'off'
  // Windows protects the key itself, with the user's sign-in.
  if (isWindows) return 'keyring'
  const backend = safeStorage.getSelectedStorageBackend()
  return backend === 'basic_text' || backend === 'unknown' ? 'weak' : 'keyring'
}

const otherBrowsers = () =>
  importSources(app.getPath('appData'), homedir(), isWindows ? process.env.LOCALAPPDATA : undefined)
/** What the last import did, for the settings page to tell. */
let imported: ImportResult | null = null

async function importBookmarks(profile: Profile): Promise<void> {
  const picked = await dialog.showOpenDialog({
    title: 'Import bookmarks',
    properties: ['openFile'],
    filters: [{ name: 'Bookmark files', extensions: ['html', 'htm'] }],
  })
  const file = picked.filePaths[0]
  if (picked.canceled || !file) return
  try {
    const nodes = parseBookmarksHtml(await readFile(file, 'utf8'))
    if (nodes.length) profile.bookmarks.import(nodes)
    else dialog.showErrorBox('Nothing to import', 'No bookmarks were found in that file.')
  } catch {
    dialog.showErrorBox('Import failed', 'That file could not be read.')
  }
}

async function run(
  profile: Profile,
  data: Session,
  extensions: ExtensionHost,
  a: PageAction,
): Promise<void> {
  switch (a.action) {
    case 'settings.save': {
      const patch = settingPatch(a.name, a.value)
      if (patch) profile.settings.update(patch)
      break
    }
    case 'permission.set': {
      const origin = originOf(a.origin)
      if (!origin) break
      if (a.value === 'ask') profile.permissions.reset(origin, a.kind)
      else profile.permissions.set(origin, a.kind, a.value === 'allow')
      break
    }
    case 'import.run': {
      // Only what we found ourselves, never a path from the form.
      const source = (await otherBrowsers()).find((s) => s.id === a.source)
      if (!source) break
      imported = await importBrowser(source, profile, {
        ...a,
        scratch: app.getPath('userData'),
        hasExtension: (id) => extensions.has(id),
        extensionName: async (folder) => (await readManifest(folder))?.name ?? null,
      })
      break
    }
    case 'browser.default':
      try {
        await (isWindows ? openDefaultApps() : makeDefaultBrowser())
      } catch {
        dialog.showErrorBox(
          'Could not change the default browser',
          'Choose Boogle Woogle in the system settings, under default applications.',
        )
      }
      break
    case 'history.delete':
      profile.history.delete(a.url)
      profile.favicons.forget(a.url)
      break
    case 'site.remove':
      await removeSite(data, a.domain)
      break
    case 'data.clear':
      await clearData(data, profile, a)
      break
    case 'extensions.add':
      await extensions.addUnpacked()
      break
    case 'extensions.remove':
      extensions.remove(a.path)
      break
    case 'extensions.update':
      await extensions.approveUpdate(a.path)
      break
    case 'extensions.enable':
      await extensions.setEnabled(a.path, a.on)
      break
    case 'bookmarks.import':
      await importBookmarks(profile)
      break
    case 'bookmarks.remove':
      profile.bookmarks.remove(a.id)
      break
    case 'bookmarks.folder':
      profile.bookmarks.add(a.title, null, a.parent)
      break
    case 'bookmarks.update':
      profile.bookmarks.update(a.id, a)
      break
  }
}

/**
 * Serves the boogle:// pages for one session. `data` is the session whose cookies and site data
 * the privacy page manages (always the normal one).
 */
export function handleInternalScheme(
  ses: Session,
  profile: Profile,
  data: Session,
  extensions: ExtensionHost,
  articles: ArticleStore,
  theme: () => Theme,
  engine: () => EngineState,
  memory: (a: MemoryAction) => Promise<MemoryInfo | { said: string } | null>,
): void {
  /** Every page's own styles are written in the theme's variables, which go in here. */
  const page = (html: string, csp: string | ((themeStyle: string) => string)): Response => {
    const css = themeCss(theme())
    return new Response(
      html.replace('<head>', () => `<head><style>${css}</style>`),
      {
        headers: {
          'content-type': 'text/html; charset=utf-8',
          'content-security-policy': typeof csp === 'string' ? csp : csp(css),
        },
      },
    )
  }
  ses.protocol.handle('boogle', async (request) => {
    const url = new URL(request.url)
    if (request.method === 'POST') {
      const fields = Object.fromEntries(new URLSearchParams(await request.text()))
      if (fields.token !== token) return new Response('Forbidden', { status: 403 })
      if (url.host === 'newtab') {
        const asked = MemoryAction.safeParse(fields)
        if (!asked.success) return new Response('Bad request', { status: 400 })
        return Response.json(await memory(asked.data))
      }
      const action = PageAction.safeParse(fields)
      if (!action.success) return new Response('Bad request', { status: 400 })
      await run(profile, data, extensions, action.data)
      // Back to the setting that was changed, for the scroll position and the Tab key.
      const at = action.data.action === 'settings.save' ? `#${action.data.name}` : ''
      return new Response(null, {
        status: 303,
        headers: { location: `boogle://${url.host}${url.pathname}${url.search}${at}` },
      })
    }
    switch (url.host) {
      case 'newtab': {
        const { searchEngine, windowOpacity, zen, zenSide, homeMemory } = profile.settings.get()
        // Favourites first: the links on the bookmarks bar, then the pages visited most.
        const links = new Map<string, { url: string; title: string }>()
        if (ses === data) {
          for (const { url, title } of [
            ...profile.bookmarks.children(null),
            ...profile.history.frequent(),
          ])
            if (url && links.size < 8 && !links.has(url)) links.set(url, { url, title })
        }
        const top = [...links.values()].map((l) => ({ ...l, icon: profile.favicons.get(l.url) }))
        return page(
          newTabHtml(
            searchEngine,
            top,
            profile.blocked.counts(),
            seeThrough ? windowOpacity : 100,
            zen ? zenSide : null,
            homeMemory ? token : null,
          ),
          newTabCsp(searchEngine, homeMemory),
        )
      }
      case 'history': {
        const q = url.searchParams.get('q') ?? ''
        return page(historyHtml(token, q, profile.history.search(q)), PAGE_CSP)
      }
      case 'bookmarks':
        return page(bookmarksHtml(token, profile.bookmarks.all()), PAGE_CSP)
      case 'privacy':
        return page(privacyHtml(token, await cookieSites(data)), PAGE_CSP)
      case 'extensions':
        return page(extensionsHtml(token, extensions.list()), PAGE_CSP)
      case 'settings': {
        const site = originOf(url.searchParams.get('site') ?? '')
        return page(
          settingsHtml({
            token,
            path: url.pathname.slice(1),
            query: url.searchParams.get('q') ?? '',
            settings: profile.settings.get(),
            isDefault: await (isWindows ? windowsDefaultBrowser() : defaultBrowser()),
            engine: engine(),
            cookies: cookieKey(),
            version: app.getVersion(),
            sources: await otherBrowsers(),
            imported,
            site,
            permissions: (site ? [site] : profile.permissions.origins()).map((origin) => ({
              origin,
              answers: profile.permissions.forOrigin(origin),
            })),
            engineIcon: profile.favicons.get(
              SEARCH_ENGINES[profile.settings.get().searchEngine].action,
            ),
          }),
          SETTINGS_CSP,
        )
      }
      case 'reader': {
        const article = articles.get(request.url)
        if (article) return page(readerHtml(article), readerCsp)
        break
      }
      case 'error': {
        const info = parseErrorUrl(request.url)
        if (info) return page(errorPageHtml(info), ERROR_CSP)
      }
    }
    return new Response('Not found', { status: 404 })
  })
}
