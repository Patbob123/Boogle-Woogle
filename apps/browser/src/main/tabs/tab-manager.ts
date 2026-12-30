import type {
  FindResult,
  HistoryDirection,
  HistoryEntry,
  NavAction,
  TabInfo,
  TabsState,
} from '@boogle/protocol'
import {
  type BaseWindow,
  type Input,
  type NavigationEntry,
  type WebContents,
  WebContentsView,
} from 'electron'
import { showContextMenu } from '../context-menu'
import { errorPageUrl, failedUrlOf, isCertError, isErrorPage, parseErrorUrl } from '../error-page'
import type { ExtensionHost } from '../extensions/host'
import type { Bounds } from '../layout'
import type { PageBlocker } from '../net/adblock'
import { originOf } from '../net/permissions'
import type { SiteGuard } from '../net/site-guard'
import { togglePip } from '../pip'
import { type FaviconStore, fetchIcon } from '../profile/favicons'
import type { HistoryStore } from '../profile/history'
import type { SavedWindow } from '../profile/session'
import { type ArticleStore, looksReadable, readArticle } from '../reader/reader'
import {
  isExtensionPage,
  isInternalPage,
  isLoadable,
  isNewTab,
  isTabUrl,
  NEWTAB_URL,
  readerSource,
} from '../url'
import type { Command } from './shortcuts'
import { shortcutFor } from './shortcuts'
import { hasUnsavedInput, maySleep } from './sleep'
import { levelToPercent, stepZoom, type ZoomStore, zoomHost } from './zoom'

/** New tab pages let the window show through; everything else gets the white canvas pages expect. */
const CLEAR = '#00000000'
const CANVAS = '#ffffffff'
const MAX_CLOSED = 20
const MAX_HISTORY = 15
const COUNT_DELAY = 250

class Tab {
  view: WebContentsView
  title = ''
  favicon: string | null = null
  /** Goes up with every new page and icon list, so a slow download can't replace a newer icon. */
  iconRun = 0
  audible = false
  pinned = false
  /** Blocked requests by the origin of their page: the last ones of a page can come after the next has begun. */
  blocked = new Map<string, number>()
  /** What `blocked` was when the latest navigation started. */
  blockedBefore = new Map<string, number>()
  /** The address of a tab that isn't loaded (restored or asleep), until it is shown and loads it. */
  pending: string | null = null
  /** A sleeping tab's back/forward list, with the scroll positions and form contents. */
  history: { entries: NavigationEntry[]; index: number } | null = null
  /** The next page to arrive is one the user already had open, so it isn't a new visit. */
  waking = false
  /** Playing sound or video, even if muted. */
  playing = false
  /** Allowed to use the camera or microphone. */
  capturing = false
  /** The page looks like an article, so reader mode is on offer. */
  readable = false
  /** When it was last on screen. */
  shownAt = Date.now()
  /** Being asked whether it may sleep. */
  asking = false
  /** The address last asked for, which stands in until the first navigation commits. */
  requested = ''

  constructor(
    readonly id: number,
    private readonly partition: string | undefined,
  ) {
    this.view = this.newView()
  }

  private newView(): WebContentsView {
    const view = new WebContentsView({
      // Untrusted content: sandboxed, isolated, no preload.
      webPreferences: {
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        partition: this.partition,
        // A page that loads must not take the cursor out of the address bar.
        focusOnNavigation: false,
        // Chromium's PDF viewer counts as one. There are no others any more.
        plugins: true,
      },
    })
    view.setBackgroundColor(CLEAR)
    return view
  }

  /** Let go of the page and its process, keeping what is needed to bring it back. */
  sleep(): void {
    const old = this.wc
    const nav = old.navigationHistory
    this.title ||= old.getTitle()
    this.history = { entries: nav.getAllEntries(), index: nav.getActiveIndex() }
    this.pending = old.getURL()
    this.audible = false
    this.playing = false
    this.view = this.newView()
    this.wc.audioMuted = old.audioMuted
    old.close()
  }

  /** Load the page of a tab that isn't loaded. */
  wake(): void {
    if (!this.pending) return
    this.requested = this.pending
    this.pending = null
    this.waking = true
    if (this.history) void this.wc.navigationHistory.restore(this.history)
    else void this.wc.loadURL(this.requested)
    this.history = null
  }

  get wc() {
    return this.view.webContents
  }

  /** The address to show: the page behind an error page, nothing for the new tab page. */
  get displayUrl(): string {
    const url = this.pending ?? (this.wc.getURL() || this.requested)
    if (isErrorPage(url)) return failedUrlOf(url) ?? ''
    return isNewTab(url) ? '' : (readerSource(url) ?? url)
  }

  /** The origin its blocked requests are counted under; in reader mode, that of the site. */
  get site(): string {
    return originOf(readerSource(this.displayUrl) ?? this.displayUrl) ?? ''
  }

  /** `letThrough`: the user turned ad blocking off for this site. */
  info(letThrough = false): TabInfo {
    return {
      id: this.id,
      title: this.title || this.wc.getTitle() || '',
      url: this.displayUrl,
      favicon: this.favicon,
      loading: this.wc.isLoading(),
      audible: this.audible,
      muted: this.wc.audioMuted,
      pinned: this.pinned,
      zoom: levelToPercent(this.wc.getZoomLevel()),
      blocked: letThrough ? null : (this.blocked.get(this.site) ?? 0),
      asleep: this.pending !== null,
      reader: readerSource(this.wc.getURL()) ? 'on' : this.readable ? 'offer' : 'no',
    }
  }
}

const sameOrigin = (a: string, b: string): boolean => new URL(a).host === new URL(b).host

export interface TabManagerOptions {
  win: BaseWindow
  /** Session partition for every tab; undefined is the user's normal profile. */
  partition?: string
  zoom: ZoomStore
  /** Where visits are recorded; null to record nothing. */
  history: HistoryStore | null
  favicons: FaviconStore
  searchUrl: (query: string) => string
  isBookmarked: (url: string) => boolean
  /** A site's stored icon has changed. */
  onNewIcon: () => void
  blocker: PageBlocker
  guard: SiteGuard
  /** null in private windows. */
  extensions: ExtensionHost | null
  articles: ArticleStore
  /** Put a page on screen, above the chrome UI unless that is showing something over the page. */
  attach: (view: WebContentsView) => void
  /** Where the page card goes, in window coordinates. */
  bounds: () => Bounds & { radius: number }
  onChange: (state: TabsState) => void
  onFindResult: (result: FindResult) => void
  onCommand: (command: Command, source: 'page' | 'chrome') => void
  onBlankActive: () => void
  /** Minutes until a background tab goes to sleep; 0 for never. */
  sleepAfter: () => number
  /** May this page's site show notifications? */
  notifies: (url: string) => boolean
  /** A tab navigated to another document, or closed. */
  onTabReset: (id: number) => void
}

/**
 * Owns every tab of one window. Each tab is one WebContentsView; only the active one is attached,
 * so background tabs cost no compositing.
 */
export class TabManager {
  private tabs: Tab[] = []
  private activeId: number | null = null
  private nextId = 1
  private closed: string[] = []
  private notifyTimer: NodeJS.Timeout | null = null
  private countTimer: NodeJS.Timeout | null = null

  constructor(private readonly o: TabManagerOptions) {}

  get active(): Tab | undefined {
    return this.tabs.find((t) => t.id === this.activeId)
  }

  idOf(wc: WebContents): number | undefined {
    return this.tabs.find((t) => t.view.webContents === wc)?.id
  }

  state(): TabsState {
    const nav = this.active?.wc.navigationHistory
    return {
      tabs: this.tabs.map((t) =>
        t.info(this.o.blocker.isLetThrough(readerSource(t.displayUrl) ?? t.displayUrl)),
      ),
      activeId: this.activeId,
      canGoBack: !!nav?.canGoBack(),
      canGoForward: !!nav?.canGoForward(),
      bookmarked: !!this.active && this.o.isBookmarked(this.active.displayUrl),
      storeOffer: this.o.extensions?.storeOffer(this.active?.displayUrl ?? '') ?? null,
    }
  }

  /** Coalesces bursts of webContents events into one UI update per frame. */
  notify(): void {
    if (this.notifyTimer) return
    this.notifyTimer = setTimeout(() => {
      this.notifyTimer = null
      this.o.onChange(this.state())
    }, 16)
  }

  /** A request of a page in this tab was blocked. Pages can cause hundreds, so the count updates lazily. */
  countBlocked(wc: WebContents, page: string): void {
    const tab = this.tabs.find((t) => t.view.webContents === wc)
    if (!tab) return
    const site = originOf(page) ?? ''
    tab.blocked.set(site, (tab.blocked.get(site) ?? 0) + 1)
    this.countTimer ??= setTimeout(() => {
      this.countTimer = null
      this.notify()
    }, COUNT_DELAY)
  }

  snapshot(): SavedWindow | null {
    if (!this.tabs.length) return null
    return {
      tabs: this.tabs.map((t) => {
        const url = t.displayUrl
        return { url: isTabUrl(url) ? url : NEWTAB_URL, title: t.info().title, pinned: t.pinned }
      }),
      active: Math.max(
        0,
        this.tabs.findIndex((t) => t.id === this.activeId),
      ),
    }
  }

  /** Recreate saved tabs. Only the active one loads now; the rest load when first shown. */
  restore(saved: SavedWindow): void {
    for (const s of saved.tabs) {
      const tab = new Tab(this.nextId++, this.o.partition)
      this.wire(tab)
      tab.pending = s.url
      tab.title = s.title
      tab.pinned = s.pinned
      tab.favicon = this.o.favicons.get(s.url)
      this.tabs.push(tab)
    }
    const active = this.tabs[saved.active] ?? this.tabs[0]
    if (active) this.activate(active.id)
  }

  create(url?: string, opts: { activate?: boolean; index?: number } = {}): Tab {
    const tab = new Tab(this.nextId++, this.o.partition)
    this.wire(tab)
    const at = opts.index ?? this.tabs.length
    this.tabs.splice(Math.min(at, this.tabs.length), 0, tab)
    const target = url ?? NEWTAB_URL
    if (isTabUrl(target) || isExtensionPage(target)) {
      tab.requested = target
      void tab.wc.loadURL(target)
    }
    if (opts.activate ?? true) this.activate(tab.id)
    else this.notify()
    return tab
  }

  activate(id: number): void {
    const next = this.tabs.find((t) => t.id === id)
    if (!next || next.id === this.activeId) return
    const prev = this.active
    if (prev) {
      prev.wc.stopFindInPage('clearSelection')
      this.o.win.contentView.removeChildView(prev.view)
      prev.shownAt = Date.now()
    }
    this.activeId = id
    next.wake()
    this.o.attach(next.view)
    this.layout()
    this.o.extensions?.selectTab(next.wc)
    if (next.displayUrl) next.wc.focus()
    else this.o.onBlankActive()
    this.notify()
    this.sleepIdle()
  }

  /** Put the tabs to sleep that haven't been looked at for a while and aren't doing anything. */
  sleepIdle(): void {
    for (const tab of this.tabs) void this.sleepIfIdle(tab)
  }

  private isIdle(tab: Tab): boolean {
    const { wc } = tab
    const url = wc.getURL()
    return maySleep(
      {
        active: tab.id === this.activeId,
        pinned: tab.pinned,
        settled: !tab.pending && isLoadable(url) && !wc.isLoading(),
        playing: tab.audible || (wc.audioMuted && tab.playing),
        capturing: tab.capturing,
        notifies: this.o.notifies(url),
        devtools: wc.isDevToolsOpened(),
        shownAt: tab.shownAt,
      },
      this.o.sleepAfter(),
      Date.now(),
    )
  }

  private async sleepIfIdle(tab: Tab): Promise<void> {
    if (tab.asking || !this.isIdle(tab)) return
    tab.asking = true
    const unsaved = await hasUnsavedInput(tab.wc)
    tab.asking = false
    // Asking took a moment: the tab may be closed, or in use again.
    if (unsaved || !this.tabs.includes(tab) || !this.isIdle(tab)) return
    this.o.onTabReset(tab.id)
    tab.sleep()
    this.wire(tab)
    this.notify()
  }

  capturing(wc: WebContents): void {
    const tab = this.tabs.find((t) => t.view.webContents === wc)
    if (tab) tab.capturing = true
  }

  close(id: number): void {
    const i = this.tabs.findIndex((t) => t.id === id)
    const tab = this.tabs[i]
    if (!tab) return
    const url = tab.displayUrl
    if (url && isLoadable(url)) {
      this.closed.push(url)
      if (this.closed.length > MAX_CLOSED) this.closed.shift()
    }
    this.tabs.splice(i, 1)
    this.o.onTabReset(id)
    if (this.activeId === id) {
      this.o.win.contentView.removeChildView(tab.view)
      this.activeId = null
      const neighbour = this.tabs[Math.min(i, this.tabs.length - 1)]
      if (neighbour) this.activate(neighbour.id)
    }
    if (!tab.wc.isDestroyed()) tab.wc.close()
    if (this.tabs.length === 0) this.o.win.close()
    else this.notify()
  }

  /** Window is going away: release every page. */
  destroyAll(): void {
    if (this.countTimer) clearTimeout(this.countTimer)
    for (const t of this.tabs) if (!t.wc.isDestroyed()) t.wc.close()
    this.tabs = []
    this.activeId = null
  }

  closeOthers(id: number): void {
    for (const t of [...this.tabs]) if (t.id !== id && !t.pinned) this.close(t.id)
  }

  reopen(): void {
    const url = this.closed.pop()
    if (url) this.create(url)
  }

  duplicate(id: number): void {
    const t = this.tabs.find((x) => x.id === id)
    if (!t) return
    this.create(t.displayUrl || undefined, { index: this.tabs.indexOf(t) + 1 })
  }

  move(id: number, index: number): void {
    const from = this.tabs.findIndex((t) => t.id === id)
    const tab = this.tabs[from]
    if (!tab) return
    this.tabs.splice(from, 1)
    // Pinned tabs stay in front of unpinned ones.
    const pinnedCount = this.tabs.filter((t) => t.pinned).length
    const clamped = tab.pinned ? Math.min(index, pinnedCount) : Math.max(index, pinnedCount)
    this.tabs.splice(Math.min(clamped, this.tabs.length), 0, tab)
    this.notify()
  }

  pin(id: number, pinned: boolean): void {
    const tab = this.tabs.find((t) => t.id === id)
    if (!tab || tab.pinned === pinned) return
    tab.pinned = pinned
    this.move(id, pinned ? 0 : this.tabs.length)
  }

  mute(id: number, muted: boolean): void {
    const tab = this.tabs.find((t) => t.id === id)
    if (!tab) return
    tab.wc.audioMuted = muted
    this.notify()
  }

  step(delta: 1 | -1): void {
    if (this.tabs.length < 2) return
    const i = this.tabs.findIndex((t) => t.id === this.activeId)
    const next = this.tabs[(i + delta + this.tabs.length) % this.tabs.length]
    if (next) this.activate(next.id)
  }

  goto(n: number): void {
    const tab = n >= 9 ? this.tabs.at(-1) : this.tabs[n - 1]
    if (tab) this.activate(tab.id)
  }

  navigate(url: string): void {
    const tab = this.active
    if (!tab || !isTabUrl(url)) return
    void tab.wc.loadURL(url)
    if (!isNewTab(url)) tab.wc.focus()
  }

  nav(action: NavAction, homeUrl: string): void {
    const tab = this.active
    if (!tab) return
    const wc = tab.wc
    switch (action) {
      case 'back':
        if (wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack()
        break
      case 'forward':
        if (wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward()
        break
      case 'reload':
      case 'hardReload': {
        // On an error page, "reload" retries the page that failed.
        const failed = failedUrlOf(wc.getURL())
        if (failed) this.navigate(failed)
        else if (action === 'reload') wc.reload()
        else wc.reloadIgnoringCache()
        break
      }
      case 'stop':
        wc.stop()
        break
      case 'home':
        this.navigate(homeUrl)
        break
      case 'reader':
        void this.toggleReader()
        break
      case 'zoomReset':
        this.setZoom(tab, 0)
        break
    }
  }

  /** Show the page's article on its own, or go back to the page. */
  async toggleReader(): Promise<void> {
    const wc = this.active?.wc
    if (!wc) return
    const url = wc.getURL()
    const source = readerSource(url)
    if (source) {
      const nav = wc.navigationHistory
      // Going back finds the page as it was, where it was scrolled to.
      if (nav.getEntryAtIndex(nav.getActiveIndex() - 1)?.url === source) nav.goBack()
      else void wc.loadURL(source)
      return
    }
    if (!isLoadable(url)) return
    const article = await readArticle(wc).catch(() => null)
    if (article && !wc.isDestroyed() && wc.getURL() === url)
      void wc.loadURL(this.o.articles.add(article, url))
  }

  /** The first frame with a video gets it: players are often embedded. */
  async pip(): Promise<void> {
    for (const frame of this.active?.wc.mainFrame.framesInSubtree ?? [])
      if (await togglePip(frame)) return
  }

  private async checkReadable(tab: Tab): Promise<void> {
    const wc = tab.wc
    const url = wc.getURL()
    const readable = await looksReadable(wc).catch(() => false)
    if (wc.isDestroyed() || tab.wc !== wc || wc.getURL() !== url || tab.readable === readable)
      return
    tab.readable = readable
    this.notify()
  }

  // --- history menu (long-press back/forward) ---

  history(direction: HistoryDirection): HistoryEntry[] {
    const nav = this.active?.wc.navigationHistory
    if (!nav) return []
    const entries = nav.getAllEntries()
    const here = nav.getActiveIndex()
    const out: HistoryEntry[] = []
    const indexes =
      direction === 'back'
        ? Array.from({ length: here }, (_, k) => here - 1 - k)
        : Array.from({ length: Math.max(0, entries.length - here - 1) }, (_, k) => here + 1 + k)
    for (const index of indexes.slice(0, MAX_HISTORY)) {
      const e = entries[index]
      if (!e) continue
      out.push({ index, title: isNewTab(e.url) ? 'New tab' : e.title || e.url, url: e.url })
    }
    return out
  }

  goToHistory(index: number): void {
    const nav = this.active?.wc.navigationHistory
    if (nav && index >= 0 && index < nav.length()) nav.goToIndex(index)
  }

  // --- find in page ---

  find(text: string, forward: boolean, next: boolean): void {
    this.active?.wc.findInPage(text, { forward, findNext: next })
  }

  stopFind(): void {
    this.active?.wc.stopFindInPage('clearSelection')
  }

  // --- zoom (remembered per site) ---

  zoomBy(dir: 1 | -1): void {
    const tab = this.active
    if (tab) this.setZoom(tab, stepZoom(tab.wc.getZoomLevel(), dir))
  }

  private setZoom(tab: Tab, level: number): void {
    tab.wc.setZoomLevel(level)
    this.o.zoom.set(zoomHost(tab.wc.getURL()), level)
    this.notify()
  }

  private applyRememberedZoom(tab: Tab): void {
    const host = zoomHost(tab.wc.getURL())
    if (host) tab.wc.setZoomLevel(this.o.zoom.get(host))
  }

  /** Put the active page back on top of the window (after the chrome UI was raised for a popover). */
  raiseActive(): void {
    const tab = this.active
    if (tab) this.o.win.contentView.addChildView(tab.view)
  }

  /** Recolour the internal pages that are open. */
  restyle(css: string): void {
    for (const { wc } of this.tabs)
      if (wc.getURL().startsWith('boogle://')) void wc.insertCSS(css).catch(() => {})
  }

  devtools(): void {
    this.active?.wc.toggleDevTools()
  }

  layout(): void {
    const tab = this.active
    if (!tab) return
    const { radius, ...bounds } = this.o.bounds()
    tab.view.setBounds(bounds)
    tab.view.setBorderRadius(radius)
  }

  /** Use the first of the page's icons that works. */
  private async loadIcon(tab: Tab, urls: string[]): Promise<void> {
    const wc = tab.wc
    const page = wc.getURL()
    const run = ++tab.iconRun
    for (const url of urls) {
      const icon = await fetchIcon(url, (u, init) => wc.session.fetch(u, init))
      if (wc.isDestroyed() || tab.wc !== wc || tab.iconRun !== run) return
      if (!icon) continue
      if (this.o.favicons.get(page) !== icon) {
        this.o.favicons.set(page, icon)
        this.o.onNewIcon()
      }
      tab.favicon = icon
      this.notify()
      return
    }
  }

  private wire(tab: Tab): void {
    const wc = tab.wc
    this.o.extensions?.addTab(wc, this.o.win)
    const changed = () => this.notify()
    wc.on('did-start-loading', changed)
    wc.on('did-stop-loading', () => {
      changed()
      void this.checkReadable(tab)
    })
    wc.on('did-navigate-in-page', (_e, url, isMainFrame) => {
      if (isMainFrame && isLoadable(url)) this.o.history?.add(url, wc.getTitle())
      changed()
    })
    wc.on('did-navigate', (_e, url, status) => {
      if (isLoadable(url) && status < 400 && !tab.waking) this.o.history?.add(url)
      tab.waking = false
      tab.capturing = false
      tab.playing = false
      tab.iconRun++
      // The site's icon from last time, until the page says what it is now.
      tab.favicon = this.o.favicons.get(tab.displayUrl)
      tab.readable = false
      tab.view.setBackgroundColor(isNewTab(url) ? CLEAR : CANVAS)
      // Not simply 0: the new page's first requests may already have been counted.
      const count = (tab.blocked.get(tab.site) ?? 0) - (tab.blockedBefore.get(tab.site) ?? 0)
      tab.blocked = new Map([[tab.site, count]])
      tab.blockedBefore = new Map()
      this.o.blocker.pageStarted(wc)
      this.o.onTabReset(tab.id)
      this.applyRememberedZoom(tab)
      changed()
    })
    wc.on('dom-ready', () => {
      this.applyRememberedZoom(tab)
      void this.o.blocker.pageParsed(wc)
      void this.checkReadable(tab)
    })
    wc.on('did-finish-load', () => void this.o.blocker.pageParsed(wc))
    wc.on('page-title-updated', (_e, title) => {
      tab.title = title
      if (isLoadable(wc.getURL())) this.o.history?.setTitle(wc.getURL(), title)
      changed()
    })
    wc.on('page-favicon-updated', (_e, favicons) => {
      void this.loadIcon(tab, favicons)
    })
    wc.on('audio-state-changed', (e) => {
      tab.audible = e.audible
      changed()
    })
    wc.on('media-started-playing', () => {
      tab.playing = true
    })
    wc.on('media-paused', () => {
      tab.playing = false
    })
    wc.on('did-start-navigation', (e) => {
      if (e.isMainFrame && !e.isSameDocument) tab.blockedBefore = new Map(tab.blocked)
    })
    wc.on('will-navigate', (e, url) => {
      // Only main opens error pages, so a link followed from one is the user's own choice.
      const warning = parseErrorUrl(wc.getURL())
      if (warning?.url === url) this.o.guard.allow(warning)
      if (isLoadable(url)) return
      // Error pages link back to the new tab page; nothing else may reach boogle://.
      if (isNewTab(url) && isErrorPage(wc.getURL())) return
      if (isInternalPage(url) && isInternalPage(wc.getURL())) return
      if (isExtensionPage(url) && isExtensionPage(wc.getURL()) && sameOrigin(url, wc.getURL()))
        return
      e.preventDefault()
    })
    wc.on('will-redirect', (e, url) => {
      if (!isLoadable(url) && !isInternalPage(wc.getURL())) e.preventDefault()
    })
    wc.on('found-in-page', (_e, r) => {
      if (r.finalUpdate && tab.id === this.activeId) {
        this.o.onFindResult({ ordinal: r.activeMatchOrdinal, matches: r.matches })
      }
    })
    wc.on('did-fail-load', (_e, code, desc, validatedUrl, isMainFrame) => {
      // -3 is a navigation superseded by another one, not a failure.
      if (!isMainFrame || code === -3 || !isLoadable(validatedUrl)) return
      const warning = this.o.guard.failed(wc, validatedUrl, code)
      void wc.loadURL(
        errorPageUrl({
          kind: isCertError(code) ? 'cert' : 'net',
          code,
          desc,
          url: validatedUrl,
          ...warning,
        }),
      )
    })
    wc.on('render-process-gone', (_e, details) => {
      // The second is a page we let go of ourselves when its tab went to sleep.
      if (details.reason === 'clean-exit' || tab.wc !== wc) return
      void wc.loadURL(
        errorPageUrl({ kind: 'crash', code: 0, desc: details.reason, url: tab.displayUrl }),
      )
    })
    // Pages never create windows: popups and target=_blank become tabs.
    wc.setWindowOpenHandler(({ url, disposition }) => {
      if (isLoadable(url)) {
        this.create(url, {
          activate: disposition !== 'background-tab',
          index: this.indexAfter(tab),
        })
      }
      return { action: 'deny' }
    })
    wc.on('context-menu', (_e, params) =>
      showContextMenu(wc, params, {
        win: this.o.win,
        searchUrl: this.o.searchUrl,
        extra: this.o.extensions?.menuItems(wc, params) ?? [],
        openTab: (url, activate) => this.create(url, { activate, index: this.indexAfter(tab) }),
      }),
    )
    wc.on('before-input-event', (e, input: Input) => this.handleInput(e, input, 'page'))
  }

  /** Shared by page views and the chrome UI so shortcuts work wherever focus is. */
  handleInput(e: { preventDefault(): void }, input: Input, source: 'page' | 'chrome'): void {
    const command = shortcutFor(input)
    if (!command) return
    e.preventDefault()
    this.o.onCommand(command, source)
  }

  private indexAfter(tab: Tab): number {
    return this.tabs.indexOf(tab) + 1
  }
}
