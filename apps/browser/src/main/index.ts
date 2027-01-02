import { join } from 'node:path'
import {
  BookmarkAction,
  Channel,
  DownloadAction,
  ExtensionClick,
  FindAction,
  HistoryDirection,
  HistoryGo,
  LauncherAction,
  MenuCommand,
  NavAction,
  NavigateRequest,
  PermissionAnswer,
  PresetAction,
  QuestionAnswer,
  SiteAction,
  SuggestRequest,
  TabAction,
  WindowControl,
} from '@boogle/protocol'
import {
  app,
  dialog,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  ipcMain,
  Menu,
  nativeTheme,
  net,
  type Session,
  session,
  type WebContents,
} from 'electron'
import { z } from 'zod'
import { type CleanerDeps, runMemoryAction } from './cleaner'
import { DownloadManager } from './downloads/download-manager'
import { type BrowserHooks, ExtensionHost } from './extensions/host'
import { ExtensionStore } from './extensions/store'
import type { AskUser } from './external'
import { handleInternalScheme, registerInternalScheme } from './internal-pages'
import { type Launch, parseLaunch } from './launch'
import { clearLeftover } from './leftover'
import { Adblock, AdblockStore, PageBlocker } from './net/adblock'
import { buildEngine } from './net/adblock-build'
import { BlockStats } from './net/block-stats'
import { DangerList } from './net/danger-list'
import { EngineUpdates } from './net/engine-update'
import { attachPermissions, PermissionStore } from './net/permissions'
import { attachScreenShare } from './net/screen-share'
import { SiteGuard } from './net/site-guard'
import { isWindows } from './platform'
import { openProfile, type Profile } from './profile'
import { openDb, shred } from './profile/db'
import { FaviconStore } from './profile/favicons'
import type { Incoming } from './profile/presets'
import { type SavedWindow, SessionStore } from './profile/session'
import { SiteCssStore } from './profile/site-css'
import { clearData } from './profile/site-data'
import { ArticleStore } from './reader/reader'
import { MENU } from './tabs/shortcuts'
import { ZoomStore } from './tabs/zoom'
import { ThemeSource } from './theme'
import { NEWTAB_URL, resolveDrop, resolveInput } from './url'
import { BrowserWindowController } from './window'

// Run natively on Wayland when available, X11 otherwise.
app.commandLine.appendSwitch('ozone-platform-hint', 'auto')
registerInternalScheme()
// Windows groups the taskbar by this, and shows notifications only with it. The installer uses the same.
if (isWindows) app.setAppUserModelId('boogle')

// AppImage launchers add this when the system can't sandbox. Browsing without a sandbox isn't safe.
if (app.isPackaged && app.commandLine.hasSwitch('no-sandbox')) {
  dialog.showErrorBox(
    'Boogle Woogle needs a sandbox',
    'It will not run with --no-sandbox. If you did not ask for that, turn on unprivileged user namespaces on this system.',
  )
  app.exit(1)
}

// `pnpm dev` gets a profile of its own, so it can run next to the installed boogle.
if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL)
  app.setPath('userData', join(app.getPath('appData'), 'boogle-dev'))

const windows = new Set<BrowserWindowController>()
let lastFocused: BrowserWindowController | undefined
let downloads: DownloadManager
let profile: Profile
let saved: SessionStore
let lists: Adblock
let danger: DangerList
let filters: Filters
let engine: EngineUpdates
let extensions: ExtensionHost
let theme: ThemeSource
const articles = new ArticleStore()

/** Find the window whose chrome UI sent this message; anything else (pages, frames) gets nothing. */
function from(event: IpcMainEvent | IpcMainInvokeEvent): BrowserWindowController | undefined {
  for (const w of windows) if (w.owns(event)) return w
  return undefined
}

/** What stands between a session's tabs and the network. */
interface Filters {
  blocker: PageBlocker
  guard: SiteGuard
}

/** This page may use the camera, microphone or screen from now on. */
function capturing(wc: WebContents): void {
  for (const w of windows) w.tabs.capturing(wc)
}

/** Everything a session needs before tabs may use it, private ones included. */
function setUpSession(ses: Session, sessionProfile: Profile): Filters {
  // The user agent stays Electron's own, which names boogle and Electron. Don't disguise it as stock
  // Chrome: Google refused a sign-in from that, and accepted one from an Electron that said so.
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
    capturing,
    (wc, url) => void windowOf(wc)?.tabs.openExternal(wc, url),
  )
  attachScreenShare(ses, (wc) => windowOf(wc)?.win, capturing)
  handleInternalScheme(
    ses,
    sessionProfile,
    session.defaultSession,
    extensions,
    articles,
    () => theme.get(),
    () => engine.get(),
    async (a) => {
      // The page can't say which window it is in, but it is one the user is in.
      const own = [...windows].filter((w) => w.session === ses)
      const w =
        own.find((x) => x.win.isFocused()) ?? own.find((x) => x === lastFocused) ?? own.at(-1)
      return w ? runMemoryAction(cleanerFor(w), a) : null
    },
  )
  const guard = new SiteGuard({
    danger,
    httpsOnly: () => profile.settings.get().httpsOnly,
    warnDangerous: () => profile.settings.get().warnDangerous,
  })
  guard.attach(ses)
  const pageBlocker = new PageBlocker(
    lists,
    sessionProfile.adblock,
    () => profile.settings.get().blockAds,
    guard,
  )
  pageBlocker.attach(ses, (wc, page) => {
    sessionProfile.blocked.add()
    for (const w of windows) w.tabs.countBlocked(wc, page)
  })
  return { blocker: pageBlocker, guard }
}

let privateCount = 0

function openWindow(
  opts: { restore?: SavedWindow; private?: boolean; url?: string; preset?: Incoming } = {},
): BrowserWindowController {
  let partition: string | undefined
  let windowProfile = profile
  let windowFilters = filters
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
      siteCss: new SiteCssStore(scratch),
    }
    windowFilters = setUpSession(session.fromPartition(partition), windowProfile)
  }
  const w = new BrowserWindowController(
    {
      profile: windowProfile,
      ...windowFilters,
      engine: () => engine.get(),
      extensions: opts.private ? null : extensions,
      articles,
      theme: () => theme.get(),
      partition,
      downloads: (ses) => downloads.list(ses),
      saveAs: (wc, url, page) => downloads.saveAs(wc, url, page),
      newWindow: (o) => openWindow({ private: o?.private, preset: o?.preset }),
      burn: () => void burn(),
      onTabsChanged: () => saved.touch(),
      onClosing: () => {
        // Closing the last window is quitting: keep what it had open.
        if (windows.size === 1) saved.freeze()
        else if ([...windows].filter((x) => !x.private).length === 1) saved.flush()
      },
      onClosed: (closed) => {
        windows.delete(closed)
        if (lastFocused === closed) lastFocused = undefined
        if (partition) {
          const ses = session.fromPartition(partition)
          downloads.closed(ses, session.defaultSession)
          void ses.clearStorageData()
          void ses.clearCache()
        }
        if (windows.size === 0) app.quit()
        else saved.touch()
      },
    },
    opts.restore,
    opts.url,
    opts.preset,
  )
  windows.add(w)
  w.win.on('focus', () => {
    lastFocused = w
  })
  return w
}

/** For questions that aren't about one window: in the one used last. */
const askUser: AskUser = async (question) => {
  const w = lastFocused ?? [...windows].at(-1)
  if (w?.win.isMinimized()) w.win.restore()
  w?.win.focus()
  return w?.ask(question) ?? 0
}

let burning = false

async function burn(): Promise<void> {
  if (burning) return
  burning = true
  try {
    const answer = await askUser({
      icon: 'fire',
      title: 'Burn everything?',
      detail:
        'This closes all tabs and windows, also private ones, and erases your history, cookies, cache, site permissions and list of downloads. You will be signed out everywhere. It can’t be undone.\n\nBookmarks, presets, settings, extensions, zoom and CSS per site, and the files you downloaded stay.',
      buttons: [{ label: 'Cancel' }, { label: 'Burn', look: 'danger' }],
    })
    if (answer !== 1) return
    const old = [...windows]
    // First, because boogle quits when no window is left.
    openWindow()
    for (const w of old) w.win.close()
    // The pages have to be gone, or they could store something again.
    for (let i = 0; i < 50 && old.some((w) => windows.has(w)); i++)
      await new Promise((r) => setTimeout(r, 50))
    await clearData(session.defaultSession, profile, {
      action: 'data.clear',
      range: 'all',
      history: true,
      cookies: true,
      cache: true,
      permissions: true,
    })
    articles.clear()
    downloads.act(session.defaultSession, { type: 'clear', id: 0 })
    saved.flush()
    shred(profile.db)
  } catch (e) {
    dialog.showErrorBox(
      'Not everything could be erased',
      `Try “Delete browsing data” in the menu. ${e instanceof Error ? e.message : String(e)}`,
    )
  } finally {
    burning = false
  }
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
    case 'drop':
      t.openDropped(resolveDrop(a.text, profile.settings.get().searchEngine), a.here)
      break
    case 'close':
      t.close(a.id)
      break
    case 'activate':
      t.activate(a.id)
      break
    case 'place':
      t.place(a.id, a.before, a.group)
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
    case 'split':
      t.split(a.id)
      break
    case 'unsplit':
      t.unsplit(a.id)
      break
    case 'swapSides':
      t.swapSides(a.id)
      break
    case 'splitRatio':
      t.splitRatio(a.id, a.ratio)
      break
    case 'groupNew':
      t.newGroup(a.id)
      break
    case 'groupTab':
      t.setGroup(a.id, a.group)
      break
    case 'groupEdit':
      t.editGroup(a.group, a)
      break
    case 'ungroup':
      t.ungroup(a.group)
      break
    case 'groupPlace':
      t.placeGroup(a.group, a.before)
      break
    case 'groupClose':
      t.closeGroup(a.group)
      break
  }
})

handle(Channel.navAction, NavAction, (w, a) => w.tabs.nav(a, NEWTAB_URL))
handle(Channel.findAction, FindAction, (w, a) => w.find(a))
handle(Channel.historyGo, HistoryGo, (w, go) => w.tabs.goToHistory(go.index))
handle(Channel.downloadAction, DownloadAction, (w, a) => downloads.act(w.session, a))
handle(Channel.bookmarkPage, z.undefined(), (w) => w.bookmarkPage())
handle(Channel.bookmarkAction, BookmarkAction, (w, a) => w.bookmarkAction(a))
handle(Channel.permissionAnswer, PermissionAnswer, (w, a) => w.prompts.answer(a.id, a.answer))
handle(Channel.extensionClick, ExtensionClick, (w, c) => w.clickExtension(c))
handle(Channel.storeAdd, z.undefined(), (w) => w.addStoreExtension())
handle(Channel.questionAnswer, QuestionAnswer, (w, a) => w.answerQuestion(a.id, a.button))
handle(Channel.siteAction, SiteAction, (w, a) => void w.siteAction(a))
ipcMain.handle(Channel.backdrop, (event) => from(event)?.tabs.pictures() ?? [])
ipcMain.handle(Channel.siteInfo, (event) => from(event)?.siteInfo() ?? null)
handle(Channel.tabPictures, z.undefined(), (w) => void w.tabs.takePictures())
handle(Channel.launcherAction, LauncherAction, (w, a) => w.launcherAction(a))
handle(Channel.presetAction, PresetAction, (w, a) => w.presetAction(a))
ipcMain.handle(Channel.tabPreview, (event, payload: unknown) => {
  const id = z.number().int().safeParse(payload)
  return (id.success && from(event)?.tabs.preview(id.data)) || null
})

const cleanerFor = (w: BrowserWindowController): CleanerDeps => ({
  session: w.session,
  profile: w.private ? null : profile,
  tabs: w.tabs,
  downloads: {
    finished: () => downloads.finished(w.session),
    clear: () => downloads.act(w.session, { type: 'clear', id: 0 }),
  },
  ask: (q) => w.ask(q),
  sleep: async () => {
    const slept = await Promise.all([...windows].map((x) => x.tabs.sleepNow()))
    return slept.reduce((a, b) => a + b, 0)
  },
})
handle(Channel.menuCommand, MenuCommand, (w, c) => w.runCommand(MENU[c]))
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
if (app.requestSingleInstanceLock()) clearLeftover(app.getPath('userData'))
else app.exit()
// A link from another program goes to the window that was used last.
let started = false
const waiting: Launch[] = []
app.on('second-instance', (_e, argv) => {
  const launch = parseLaunch(argv)
  if (started) open(launch)
  else waiting.push(launch)
})

function open(launch: Launch): void {
  const target = launch.private
    ? undefined
    : (normalWindows().find((w) => w === lastFocused) ?? normalWindows().at(-1))
  const [first, ...rest] = launch.urls
  if (!target || !first) {
    const w = openWindow({ private: launch.private, url: first })
    for (const url of rest) w.tabs.create(url, { activate: false })
    return
  }
  for (const url of launch.urls) target.tabs.create(url)
  if (target.win.isMinimized()) target.win.restore()
  target.win.focus()
}

// Electron's own menu is invisible here, but its shortcuts work on whatever has the keyboard: Ctrl+Shift+I
// opened the developer tools on boogle's bars. All shortcuts are in tabs/shortcuts.ts.
Menu.setApplicationMenu(null)

app.whenReady().then(async () => {
  // The number goes up when our own rules change, so that they don't wait for the next daily update.
  lists = new Adblock(
    join(app.getPath('userData'), 'adblock-2.bin'),
    buildEngine,
    join(app.getPath('userData'), 'adblock.bin'),
  )
  // Before any tab exists, so restored tabs are filtered from their first request.
  danger = new DangerList(join(app.getPath('userData'), 'dangerous-sites.txt'), (url) =>
    net.fetch(url, { credentials: 'omit' }),
  )
  await Promise.all([lists.load(), danger.load()])
  profile = openProfile(app.getPath('userData'), () => {
    applyThemeMode()
    for (const w of windows) w.profileChanged()
  })
  theme = new ThemeSource({
    file: join(app.getPath('appData'), 'theme', 'theme.conf'),
    // There is no theme.conf on Windows.
    mode: () => {
      const { theme: mode } = profile.settings.get()
      return isWindows && mode === 'desktop' ? 'system' : mode
    },
    systemIsDark: () => nativeTheme.shouldUseDarkColors,
    onChange: () => {
      for (const w of windows) w.themeChanged()
    },
  })
  applyThemeMode()
  nativeTheme.on('updated', () => theme.refresh())
  downloads = new DownloadManager(
    () => {
      for (const w of windows) w.send(Channel.downloadsState, downloads.list(w.session))
    },
    askUser,
    () => profile.settings.get().askDownload,
  )
  engine = new EngineUpdates(
    process.versions.electron,
    (url) => net.fetch(url, { credentials: 'omit' }),
    () => {
      for (const w of windows) w.engineChanged()
    },
  )
  extensions = extensionHost()
  filters = setUpSession(session.defaultSession, profile)
  // Also before any tab, so extensions see restored pages from the start, as in other browsers.
  await extensions.loadAll()
  saved = new SessionStore(profile.db, () =>
    [...windows].flatMap((w) => (w.private ? [] : (w.tabs.snapshot() ?? []))),
  )
  const last = profile.settings.get().restoreSession ? saved.load() : []
  if (last.length) for (const w of last) openWindow({ restore: w })
  const launch = parseLaunch(process.argv)
  // Links from the command line join the restored tabs; without any, there is just the one window.
  if (!last.length) openWindow({ url: launch.private ? undefined : launch.urls.shift() })
  if (launch.private || launch.urls.length) open(launch)
  started = true
  for (const l of waiting.splice(0)) open(l)
  // Without lists nothing is blocked, so get them now; an update can wait until startup is over.
  if (lists.ready) setTimeout(() => void lists.refresh(), 15_000)
  else void lists.refresh()
  if (danger.ready) setTimeout(() => void danger.refresh(), 20_000)
  else void danger.refresh()
  // Boogle can stay open for days, and dangerous sites come and go within hours.
  setInterval(() => void danger.refresh(), 3_600_000)
  setTimeout(() => void engine.check(), 60_000)
  setInterval(() => void engine.check(), 6 * 3_600_000)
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
