import { join } from 'node:path'
import {
  BookmarkOpen,
  Channel,
  DownloadAction,
  ExtensionClick,
  FindAction,
  HistoryDirection,
  HistoryGo,
  NavAction,
  NavigateRequest,
  PermissionAnswer,
  SiteAdblock,
  SitePermissionReset,
  SuggestRequest,
  TabAction,
  WindowControl,
} from '@boogle/protocol'
import {
  app,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  ipcMain,
  nativeTheme,
  type Session,
  session,
  type WebContents,
} from 'electron'
import { z } from 'zod'
import { DownloadManager } from './downloads/download-manager'
import { type BrowserHooks, ExtensionHost } from './extensions/host'
import { ExtensionStore } from './extensions/store'
import { handleInternalScheme, registerInternalScheme } from './internal-pages'
import { Adblock, AdblockStore, PageBlocker } from './net/adblock'
import { buildEngine } from './net/adblock-build'
import { BlockStats } from './net/block-stats'
import { attachPermissions, PermissionStore } from './net/permissions'
import { openProfile, type Profile } from './profile'
import { openDb } from './profile/db'
import { FaviconStore } from './profile/favicons'
import { type SavedWindow, SessionStore } from './profile/session'
import { ArticleStore } from './reader/reader'
import { ZoomStore } from './tabs/zoom'
import { ThemeSource } from './theme'
import { NEWTAB_URL, resolveInput } from './url'
import { BrowserWindowController } from './window'

// Run natively on Wayland when available, X11 otherwise.
app.commandLine.appendSwitch('ozone-platform-hint', 'auto')
registerInternalScheme()

const windows = new Set<BrowserWindowController>()
let downloads: DownloadManager
let profile: Profile
let saved: SessionStore
let lists: Adblock
let blocker: PageBlocker
let extensions: ExtensionHost
let theme: ThemeSource
const articles = new ArticleStore()

/** Find the window whose chrome UI sent this message; anything else (pages, frames) gets nothing. */
function from(event: IpcMainEvent | IpcMainInvokeEvent): BrowserWindowController | undefined {
  for (const w of windows) if (w.owns(event)) return w
  return undefined
}

/** Everything a session needs before tabs may use it, private ones included. */
function setUpSession(ses: Session, sessionProfile: Profile): PageBlocker {
  // Look like stock Chrome so sites that reject "embedded browsers" don't.
  ses.setUserAgent(ses.getUserAgent().replace(/\s(Electron|boogle)\/\S+/gi, ''))
  downloads.attach(ses)
  attachPermissions(
    ses,
    sessionProfile.permissions,
    (wc, origin, kinds) => {
      for (const w of windows) {
        const tabId = w.tabs.idOf(wc)
        if (tabId !== undefined) return w.prompts.ask(tabId, origin, kinds)
      }
      return Promise.resolve(false)
    },
    (wc) => {
      for (const w of windows) w.tabs.capturing(wc)
    },
  )
  handleInternalScheme(ses, sessionProfile, session.defaultSession, extensions, articles, () =>
    theme.get(),
  )
  const pageBlocker = new PageBlocker(
    lists,
    sessionProfile.adblock,
    () => profile.settings.get().blockAds,
  )
  pageBlocker.attach(ses, (wc) => {
    sessionProfile.blocked.add()
    for (const w of windows) w.tabs.countBlocked(wc)
  })
  return pageBlocker
}

let privateCount = 0

function openWindow(
  opts: { restore?: SavedWindow; private?: boolean; url?: string } = {},
): BrowserWindowController {
  let partition: string | undefined
  let windowProfile = profile
  let windowBlocker = blocker
  if (opts.private) {
    // No "persist:" prefix, so the partition only ever exists in memory.
    partition = `private-${++privateCount}`
    const scratch = openDb(':memory:')
    windowProfile = {
      ...profile,
      zoom: new ZoomStore(null),
      permissions: new PermissionStore(scratch),
      adblock: new AdblockStore(scratch),
      blocked: new BlockStats(scratch),
      favicons: new FaviconStore(scratch),
    }
    windowBlocker = setUpSession(session.fromPartition(partition), windowProfile)
  }
  const w = new BrowserWindowController(
    {
      profile: windowProfile,
      blocker: windowBlocker,
      extensions: opts.private ? null : extensions,
      articles,
      theme: () => theme.get(),
      partition,
      downloads: () => downloads.list(),
      newWindow: (o) => openWindow({ private: o?.private }),
      onTabsChanged: () => saved.touch(),
      onClosing: () => {
        // Closing the last window is quitting: keep what it had open.
        if (windows.size === 1) saved.freeze()
        else if ([...windows].filter((x) => !x.private).length === 1) saved.flush()
      },
      onClosed: (closed) => {
        windows.delete(closed)
        if (partition) {
          const ses = session.fromPartition(partition)
          void ses.clearStorageData()
          void ses.clearCache()
        }
        if (windows.size === 0) app.quit()
        else saved.touch()
      },
    },
    opts.restore,
    opts.url,
  )
  windows.add(w)
  return w
}

const windowOf = (wc: WebContents) => [...windows].find((w) => w.tabs.idOf(wc) !== undefined)
const normalWindows = () => [...windows].filter((w) => !w.private)

/** What extensions can do to the browser. They only ever see normal windows. */
function extensionHost(): ExtensionHost {
  const hooks: BrowserHooks = {
    createTab: (url, active, windowId) => {
      const open = normalWindows()
      const w =
        open.find((x) => x.win.id === windowId) ??
        open.find((x) => x.win.isFocused()) ??
        open[0] ??
        openWindow()
      return [w.tabs.create(url, { activate: active }).wc, w.win]
    },
    selectTab: (wc) => {
      const w = windowOf(wc)
      const id = w?.tabs.idOf(wc)
      if (w && id !== undefined) w.tabs.activate(id)
    },
    closeTab: (wc) => {
      const w = windowOf(wc)
      const id = w?.tabs.idOf(wc)
      if (w && id !== undefined) w.tabs.close(id)
    },
    createWindow: (url) => openWindow({ url }).win,
    showPopup: (win, id, url, right) => {
      normalWindows()
        .find((w) => w.win === win)
        ?.showPopup(id, url, right)
    },
    buttonsChanged: () => {
      for (const w of normalWindows()) void w.sendButtons()
    },
    storeChanged: () => {
      for (const w of normalWindows()) w.tabs.notify()
    },
  }
  return new ExtensionHost(
    session.defaultSession,
    new ExtensionStore(profile.db),
    hooks,
    join(app.getPath('userData'), 'Extensions'),
  )
}

/** Choosing light or dark also asks websites for it; the other modes leave that to the system. */
function applyThemeMode(): void {
  const mode = profile.settings.get().theme
  nativeTheme.themeSource = mode === 'dark' || mode === 'light' ? mode : 'system'
  theme.refresh()
}

/** Register a handler that only runs for the chrome UI of a window, with a validated payload. */
function handle<T>(
  channel: string,
  schema: { safeParse(v: unknown): { success: true; data: T } | { success: false } },
  run: (w: BrowserWindowController, data: T) => void,
): void {
  ipcMain.on(channel, (event, payload: unknown) => {
    const w = from(event)
    if (!w) return
    const parsed = schema.safeParse(payload)
    if (parsed.success) run(w, parsed.data)
  })
}

handle(Channel.navigate, NavigateRequest, (w, req) => {
  const url = resolveInput(req.url, profile.settings.get().searchEngine)
  if (url) w.tabs.navigate(url)
})

handle(Channel.tabAction, TabAction, (w, a) => {
  const t = w.tabs
  switch (a.type) {
    case 'new':
      t.create()
      break
    case 'close':
      t.close(a.id)
      break
    case 'activate':
      t.activate(a.id)
      break
    case 'move':
      t.move(a.id, a.index)
      break
    case 'pin':
      t.pin(a.id, a.pinned)
      break
    case 'duplicate':
      t.duplicate(a.id)
      break
    case 'mute':
      t.mute(a.id, a.muted)
      break
    case 'closeOthers':
      t.closeOthers(a.id)
      break
    case 'reopen':
      t.reopen()
      break
  }
})

handle(Channel.navAction, NavAction, (w, a) => w.tabs.nav(a, NEWTAB_URL))
handle(Channel.findAction, FindAction, (w, a) => w.find(a))
handle(Channel.historyGo, HistoryGo, (w, go) => w.tabs.goToHistory(go.index))
handle(Channel.downloadAction, DownloadAction, (_w, a) => downloads.act(a))
handle(Channel.bookmarkToggle, z.undefined(), (w) => w.toggleBookmark())
handle(Channel.bookmarkOpen, BookmarkOpen, (w, req) => w.openBookmark(req.id))
handle(Channel.permissionAnswer, PermissionAnswer, (w, a) => w.prompts.answer(a.id, a.answer))
handle(Channel.sitePermissionReset, SitePermissionReset, (w, req) => w.resetSitePermission(req))
handle(Channel.extensionClick, ExtensionClick, (w, c) => w.clickExtension(c))
handle(Channel.storeAdd, z.undefined(), (w) => w.addStoreExtension())
handle(Channel.siteAdblock, SiteAdblock, (w, req) => w.setSiteAdblock(req))
ipcMain.handle(Channel.siteInfo, (event) => from(event)?.siteInfo() ?? null)
handle(Channel.appMenu, z.undefined(), (w) => w.appMenu())
handle(Channel.overlay, z.boolean(), (w, open) => w.setOverlay(open))
handle(Channel.windowControl, WindowControl, (w, action) => {
  if (action === 'minimize') w.win.minimize()
  else if (action === 'maximize') w.win.isMaximized() ? w.win.unmaximize() : w.win.maximize()
  else w.win.close()
})

ipcMain.handle(Channel.historyList, (event, payload: unknown) => {
  const w = from(event)
  const dir = HistoryDirection.safeParse(payload)
  return w && dir.success ? w.tabs.history(dir.data) : []
})

ipcMain.handle(Channel.suggest, (event, payload: unknown) => {
  const w = from(event)
  const req = SuggestRequest.safeParse(payload)
  return w && req.success ? w.suggest(req.data) : []
})

// One boogle per profile: two would overwrite each other's session. A second launch opens a window.
if (!app.requestSingleInstanceLock()) app.exit()
app.on('second-instance', () => {
  if (app.isReady() && profile) openWindow()
})

app.whenReady().then(async () => {
  lists = new Adblock(join(app.getPath('userData'), 'adblock.bin'), buildEngine)
  // Before any tab exists, so restored tabs are filtered from their first request.
  await lists.load()
  profile = openProfile(app.getPath('userData'), () => {
    applyThemeMode()
    for (const w of windows) w.profileChanged()
  })
  theme = new ThemeSource({
    file: join(app.getPath('appData'), 'theme', 'theme.conf'),
    mode: () => profile.settings.get().theme,
    systemIsDark: () => nativeTheme.shouldUseDarkColors,
    onChange: () => {
      for (const w of windows) w.themeChanged()
    },
  })
  applyThemeMode()
  nativeTheme.on('updated', () => theme.refresh())
  downloads = new DownloadManager((list) => {
    for (const w of windows) w.send(Channel.downloadsState, list)
  })
  extensions = extensionHost()
  blocker = setUpSession(session.defaultSession, profile)
  // Also before any tab, so extensions see restored pages from the start, as in other browsers.
  await extensions.loadAll()
  saved = new SessionStore(profile.db, () =>
    [...windows].flatMap((w) => (w.private ? [] : (w.tabs.snapshot() ?? []))),
  )
  const last = profile.settings.get().restoreSession ? saved.load() : []
  if (last.length) for (const w of last) openWindow({ restore: w })
  else openWindow()
  // Without lists nothing is blocked, so get them now; an update can wait until startup is over.
  if (lists.ready) setTimeout(() => void lists.refresh(), 15_000)
  else void lists.refresh()
  setInterval(() => {
    for (const w of windows) w.tabs.sleepIdle()
  }, 60_000)
  setTimeout(() => void extensions.checkForUpdates(), 60_000)
  setInterval(() => void extensions.checkForUpdates(), 6 * 3_600_000)
})

app.on('before-quit', () => {
  saved?.freeze()
  profile?.blocked.flush()
})

// Certificate errors are never bypassed: deny, and the tab shows an error page instead.
app.on('certificate-error', (event, _wc, _url, _error, _cert, callback) => {
  event.preventDefault()
  callback(false)
})

app.on('window-all-closed', () => app.quit())
