import {
  type Backdrop,
  type FindResult,
  GroupColour,
  type HistoryDirection,
  type HistoryEntry,
  type MailApp,
  type NavAction,
  type PresetSource,
  type Split,
  type TabGroup,
  type TabInfo,
  type TabPreview,
  type TabsState,
} from '@boogle/protocol'
import {
  type BaseWindow,
  type Input,
  type NavigationEntry,
  type WebContents,
  WebContentsView,
} from 'electron'
import { splitCards } from '../../split'
import { showContextMenu } from '../context-menu'
import { errorPageUrl, failedUrlOf, isCertError, isErrorPage, parseErrorUrl } from '../error-page'
import type { ExtensionHost } from '../extensions/host'
import { type AskUser, isExternal, launch, openExternal, programFor } from '../external'
import type { Bounds } from '../layout'
import { composeUrl, isMailProgram, isWebmail, WEBMAIL, type Webmail } from '../mail'
import { processMemory } from '../memory'
import type { PageBlocker } from '../net/adblock'
import { originOf } from '../net/permissions'
import type { SiteGuard } from '../net/site-guard'
import { togglePip } from '../pip'
import { type FaviconStore, fetchIcon } from '../profile/favicons'
import type { HistoryStore } from '../profile/history'
import type { Incoming } from '../profile/presets'
import type { SavedWindow } from '../profile/session'
import type { SettingsStore } from '../profile/settings'
import { type SiteCssStore, siteHost } from '../profile/site-css'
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
import { arrange, nextColour } from './groups'
import { navigateAgain, noteNavigations } from './leave'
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
  group: number | null = null
  /** Something in the page, like a video, fills the screen. */
  filling = false
  /** The user's own CSS in the page, and which attempt put it there. */
  styleKey = ''
  styleRun = 0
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
  /** What the page looked like when it was last on screen, as a data: URL. */
  picture: string | null = null
  pictureTimer: NodeJS.Timeout | undefined
  /** When it was last on screen. */
  shownAt = Date.now()
  /** Being asked whether it may sleep. */
  asking = false
  /** The user clicked or typed in the page. */
  used = false
  /** Set while its page is asked whether it can close. */
  leaving: NodeJS.Timeout | null = null
  leavingUrl = ''
  askingToLeave = false
  /** The user said the page can go. */
  mayLeave = false
  /** Ends `mayLeave` if the page doesn't get away. */
  mayLeaveTimer: NodeJS.Timeout | undefined
  /** What boogle last did to go to another page, and when. Pages note their own (leave.ts). */
  again: (() => void) | null = null
  askedAt = 0
  /** Whether the page may ask to open a link in another program. */
  external: 'may ask' | 'asking' | 'refused' = 'may ask'
  /** The tab whose page opened this one: where closing it leads back to. */
  opener: number | null = null
  /** The address last asked for, which stands in until the first navigation commits. */
  requested = ''

  constructor(
    readonly id: number,
    private readonly partition: string | undefined,
    /** A page that another one opened, and that the two can still reach each other through. */
    guest?: WebContents,
  ) {
    // It has the web preferences of the page that opened it, which are those below.
    this.view = guest ? new WebContentsView({ webContents: guest }) : this.newView()
    this.view.setBackgroundColor(guest ? CANVAS : CLEAR)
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

  /** Its page no longer exists. While one closes, events of other pages still come in before the tab goes. */
  get gone(): boolean {
    const wc: WebContents | undefined = this.view.webContents
    return !wc || wc.isDestroyed()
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
  info(letThrough = false, partner: number | null = null): TabInfo {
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
      partner,
      group: this.group,
    }
  }
}

const sameOrigin = (a: string, b: string): boolean => new URL(a).host === new URL(b).host

export interface TabManagerOptions {
  win: BaseWindow
  /** Session partition for every tab; undefined is the user's normal profile. */
  partition?: string
  zoom: ZoomStore
  siteCss: SiteCssStore
  settings: SettingsStore
  /** Ask the user something in this window. */
  ask: AskUser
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
  /** Download something, after asking where to put it. */
  saveAs: (wc: WebContents, url: string, page: string) => void
  /** May this page's site show notifications? */
  notifies: (url: string) => boolean
  /** A tab navigated to another document, or closed. */
  onTabReset: (id: number) => void
}

/**
 * Owns every tab of one window. Each tab is one WebContentsView; only the active one is attached (in
 * split view, the one next to it as well), so background tabs cost no compositing.
 */
export class TabManager {
  private tabs: Tab[] = []
  private activeId: number | null = null
  /** What is on screen: the active tab, or two tabs from left to right. */
  private shown: Tab[] = []
  private splits: Split[] = []
  private groups: TabGroup[] = []
  private nextGroup = 1
  private nextId = 1
  private closed: string[] = []
  private notifyTimer: NodeJS.Timeout | null = null
  private countTimer: NodeJS.Timeout | null = null

  constructor(private readonly o: TabManagerOptions) {}

  get active(): Tab | undefined {
    return this.living.find((t) => t.id === this.activeId)
  }

  private get living(): Tab[] {
    return this.tabs.filter((t) => !t.gone)
  }

  /** The tabs on screen, the active one first. */
  get shownIds(): number[] {
    const ids = this.shown.map((t) => t.id)
    return ids.sort((a, b) => Number(b === this.activeId) - Number(a === this.activeId))
  }

  /** Small pictures of the pages on screen. */
  async pictures(): Promise<Backdrop[]> {
    const all = this.shown.map(async ({ id, wc }) => {
      const picture = await wc.capturePage().catch(() => null)
      if (!picture || picture.isEmpty()) return []
      return [{ id, image: picture.resize({ width: 320 }).toDataURL() }]
    })
    return (await Promise.all(all)).flat()
  }

  /** Keep small pictures of the pages on screen, for the previews of their tabs. */
  async takePictures(): Promise<void> {
    await Promise.all(this.shown.map((t) => this.takePicture(t)))
  }

  private async takePicture(tab: Tab): Promise<void> {
    // The new tab page is see-through, and not much to look at in small.
    if (tab.gone || tab.pending || !tab.displayUrl) return
    const { wc } = tab
    const url = wc.getURL()
    const picture = await wc.capturePage().catch(() => null)
    if (!picture || picture.isEmpty() || tab.gone || tab.wc !== wc || wc.getURL() !== url) return
    const small = picture.resize({
      width: Math.min(480, picture.getSize().width),
      quality: 'good',
    })
    tab.picture = `data:image/jpeg;base64,${small.toJPEG(75).toString('base64')}`
  }

  async preview(id: number): Promise<TabPreview | null> {
    const tab = this.living.find((t) => t.id === id)
    if (!tab) return null
    const memory = this.memory(await processMemory()).find((m) => m.id === id)?.bytes ?? null
    return { image: tab.picture, memory }
  }

  /** What each loaded tab uses, given that of every process. Tabs that share a process share its memory. */
  memory(processes: Map<number, number>): { id: number; bytes: number }[] {
    const loaded = this.living
      .filter((t) => !t.pending)
      .map((t) => ({
        id: t.id,
        // Frames of other sites have processes of their own.
        pids: new Set(t.wc.mainFrame.framesInSubtree.map((f) => f.osProcessId)),
      }))
    const users = (pid: number) => loaded.filter((t) => t.pids.has(pid)).length
    return loaded.map(({ id, pids }) => ({
      id,
      bytes: [...pids].reduce((sum, pid) => sum + (processes.get(pid) ?? 0) / users(pid), 0),
    }))
  }

  /** The page of a tab, asleep or not. */
  page(id: number): { url: string; title: string; icon: string | null } | null {
    const tab = this.living.find((t) => t.id === id)
    return tab ? { url: tab.displayUrl, title: tab.info().title, icon: tab.favicon } : null
  }

  /** The tab that has a site open: the active one if it does, or else the one used last. */
  withSite(url: string): number | undefined {
    const site = siteHost(url)
    const found = this.living.filter((t) => site && siteHost(t.displayUrl) === site)
    return (
      found.find((t) => t.id === this.activeId) ?? found.sort((a, b) => b.shownAt - a.shownAt)[0]
    )?.id
  }

  private byId(id: number | null): Tab | undefined {
    return this.tabs.find((t) => t.id === id)
  }

  idOf(wc: WebContents): number | undefined {
    return this.tabs.find((t) => t.view.webContents === wc)?.id
  }

  state(): TabsState {
    const nav = this.active?.wc.navigationHistory
    return {
      tabs: this.living.map((t) =>
        t.info(
          this.o.blocker.isLetThrough(readerSource(t.displayUrl) ?? t.displayUrl),
          this.partnerOf(t.id),
        ),
      ),
      activeId: this.activeId,
      canGoBack: !!nav?.canGoBack(),
      canGoForward: !!nav?.canGoForward(),
      bookmarked: !!this.active && this.o.isBookmarked(this.active.displayUrl),
      groups: this.groups,
      split: this.splitOf(this.activeId) ?? null,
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
    const tabs = this.living
    if (!tabs.length) return null
    const place = (id: number) => tabs.findIndex((t) => t.id === id)
    return {
      tabs: tabs.map((t) => {
        const url = t.displayUrl
        return {
          url: isTabUrl(url) ? url : NEWTAB_URL,
          title: t.info().title,
          pinned: t.pinned,
          group: t.group,
        }
      }),
      active: Math.max(
        0,
        tabs.findIndex((t) => t.id === this.activeId),
      ),
      groups: this.groups,
      splits: this.splits.map((s) => ({ ...s, left: place(s.left), right: place(s.right) })),
    }
  }

  /** Recreate saved tabs. Only the active one loads now; the rest load when first shown. */
  restore(saved: SavedWindow): void {
    this.groups = saved.groups.map((g) => ({ ...g }))
    this.nextGroup = Math.max(0, ...saved.groups.map((g) => g.id)) + 1
    for (const s of saved.tabs) this.addAsleep(s).pinned = s.pinned
    for (const s of saved.splits) {
      const [left, right] = [this.tabs[s.left]?.id, this.tabs[s.right]?.id]
      const free = (id?: number): id is number => id !== undefined && !this.splitOf(id)
      if (free(left) && free(right) && left !== right)
        this.splits.push({ left, right, ratio: s.ratio })
    }
    const active = this.tabs[saved.active] ?? this.tabs[0]
    this.arrange()
    if (active) this.activate(active.id)
  }

  /** A tab at the end whose page loads when it is first shown. */
  private addAsleep(s: { url: string; title: string; group: number | null }): Tab {
    const tab = new Tab(this.nextId++, this.o.partition)
    this.wire(tab)
    tab.pending = s.url
    tab.title = s.title
    tab.group = this.groups.some((g) => g.id === s.group) ? s.group : null
    tab.favicon = this.o.favicons.get(s.url)
    this.tabs.push(tab)
    return tab
  }

  /** Tabs of this window for a preset, in order and with their groups. */
  collect(from: PresetSource): Incoming {
    const tabs = this.living.filter(
      (t) =>
        isLoadable(t.displayUrl) &&
        (from.type === 'window' || (from.type === 'tab' ? t.id : t.group) === from.id),
    )
    return {
      tabs: tabs.map((t) => ({
        url: t.displayUrl,
        title: t.info().title || t.displayUrl,
        icon: t.favicon,
        group: t.group,
      })),
      // One tab on its own doesn't bring its group.
      groups:
        from.type === 'tab' ? [] : this.groups.filter((g) => tabs.some((t) => t.group === g.id)),
    }
  }

  /** Nothing is open here but new tab pages. */
  get blank(): boolean {
    return this.living.every((t) => !t.displayUrl)
  }

  /** Open the tabs of a preset behind the others. The first one loads now, the rest when first shown. */
  openAll({ tabs, groups }: Incoming): void {
    if (!tabs.length) return
    // Empty new tabs make way: the one in use, or all if there is nothing else.
    const { blank } = this
    const empty = this.living.filter(
      (t) =>
        !t.displayUrl &&
        !t.pinned &&
        this.partnerOf(t.id) === null &&
        (blank || t.id === this.activeId),
    )
    const ids = new Map(groups.map((g) => [g.id, this.nextGroup++]))
    for (const g of groups) this.groups.push({ ...g, id: ids.get(g.id) as number })
    const added = tabs.map((t) => {
      const tab = this.addAsleep({ ...t, group: ids.get(t.group ?? -1) ?? null })
      tab.favicon ??= t.icon
      return tab
    })
    this.arrange()
    this.activate((added[0] as Tab).id)
    for (const t of empty) this.close(t.id)
  }

  create(
    url?: string,
    opts: {
      activate?: boolean
      index?: number
      group?: number | null
      opener?: number
      guest?: WebContents
    } = {},
  ): Tab {
    const tab = new Tab(this.nextId++, this.o.partition, opts.guest)
    tab.opener = opts.opener ?? null
    this.wire(tab)
    const at = opts.index ?? this.tabs.length
    tab.group = opts.group ?? null
    this.tabs.splice(Math.min(at, this.tabs.length), 0, tab)
    this.arrange()
    const target = url ?? NEWTAB_URL
    // A page opened by another is loaded by Chromium.
    if (opts.guest) tab.requested = url ?? ''
    else if (isTabUrl(target) || isExtensionPage(target)) {
      tab.requested = target
      void tab.wc.loadURL(target)
    }
    if (opts.activate ?? true) this.activate(tab.id)
    else this.notify()
    return tab
  }

  activate(id: number): void {
    const next = this.living.find((t) => t.id === id)
    if (!next || next.id === this.activeId) return
    this.setActive(next)
    this.show()
    if (next.displayUrl) next.wc.focus()
    else this.o.onBlankActive()
    this.sleepIdle()
  }

  private setActive(tab: Tab): void {
    this.active?.wc.stopFindInPage('clearSelection')
    this.activeId = tab.id
    this.o.extensions?.selectTab(tab.wc)
    this.notify()
  }

  /** Bring what is on screen in line with the active tab and its split. */
  private show(): void {
    const split = this.splitOf(this.activeId)
    const wanted = (split ? [split.left, split.right] : [this.activeId]).flatMap(
      (id) => this.byId(id) ?? [],
    )
    const before = this.shown
    this.shown = wanted
    for (const tab of before) {
      if (wanted.includes(tab)) continue
      this.o.win.contentView.removeChildView(tab.view)
      tab.shownAt = Date.now()
    }
    for (const tab of wanted) {
      if (before.includes(tab)) continue
      tab.wake()
      this.o.attach(tab.view)
    }
    this.layout()
    this.notify()
  }

  // --- split view ---

  private splitOf(id: number | null): Split | undefined {
    return this.splits.find((s) => s.left === id || s.right === id)
  }

  private partnerOf(id: number): number | null {
    const s = this.splitOf(id)
    return s ? (s.left === id ? s.right : s.left) : null
  }

  /** Show a tab to the right of the active one; without one (or the active one itself), a new tab. */
  split(id?: number, url?: string): void {
    const { active } = this
    if (!active) return
    const other =
      id === undefined || id === active.id
        ? this.create(url, {
            activate: false,
            index: this.indexAfter(active),
            group: active.group,
          })
        : this.byId(id)
    if (!other || this.partnerOf(active.id) === other.id) return
    this.splits = this.splits.filter(
      (s) => ![s.left, s.right].some((x) => x === active.id || x === other.id),
    )
    this.splits.push({ left: active.id, right: other.id, ratio: 0.5 })
    this.show()
    this.activate(other.id)
  }

  unsplit(id: number): void {
    this.splits = this.splits.filter((s) => s.left !== id && s.right !== id)
    this.show()
  }

  toggleSplit(): void {
    if (this.activeId === null) return
    if (this.splitOf(this.activeId)) this.unsplit(this.activeId)
    else this.split()
  }

  swapSides(id: number): void {
    const s = this.splitOf(id)
    if (!s) return
    Object.assign(s, { left: s.right, right: s.left, ratio: 1 - s.ratio })
    this.show()
  }

  splitRatio(id: number, ratio: number): void {
    const s = this.splitOf(id)
    if (!s) return
    s.ratio = ratio
    this.layout()
    this.notify()
  }

  // --- groups ---

  /** Keep the tabs in order, and forget groups that have no tabs left. */
  private arrange(): void {
    this.tabs = arrange(this.tabs)
    this.groups = this.groups.filter((g) => this.tabs.some((t) => t.group === g.id))
    this.notify()
  }

  newGroup(id: number): void {
    const tab = this.byId(id)
    if (!tab) return
    const group = {
      id: this.nextGroup++,
      name: '',
      colour: nextColour(GroupColour.options, this.groups),
      collapsed: false,
    }
    this.groups.push(group)
    tab.pinned = false
    tab.group = group.id
    this.arrange()
  }

  setGroup(id: number, group: number | null): void {
    const tab = this.byId(id)
    if (!tab || (group !== null && !this.groups.some((g) => g.id === group))) return
    const old = tab.group
    tab.pinned = false
    tab.group = group
    if (old !== null || group !== null) {
      // To the end of the group it joins, or just behind the one it leaves.
      const rest = this.tabs.filter((t) => t !== tab)
      const last = rest.findLastIndex((t) => t.group === (group ?? old))
      rest.splice(last < 0 ? this.tabs.indexOf(tab) : last + 1, 0, tab)
      this.tabs = rest
    }
    this.arrange()
  }

  editGroup(id: number, change: Partial<Pick<TabGroup, 'name' | 'colour' | 'collapsed'>>): void {
    this.groups = this.groups.map((g) =>
      g.id === id
        ? {
            id,
            name: change.name ?? g.name,
            colour: change.colour ?? g.colour,
            collapsed: change.collapsed ?? g.collapsed,
          }
        : g,
    )
    this.notify()
  }

  ungroup(id: number): void {
    for (const t of this.tabs) if (t.group === id) t.group = null
    this.arrange()
  }

  closeGroup(id: number): void {
    for (const t of this.tabs.filter((x) => x.group === id)) this.close(t.id)
  }

  /** Put the tabs to sleep that haven't been looked at for a while and aren't doing anything. */
  sleepIdle(): void {
    for (const tab of this.living) void this.sleepIfIdle(tab)
  }

  /** The same, but without waiting. How many went. */
  async sleepNow(): Promise<number> {
    const slept = await Promise.all(this.living.map((t) => this.sleepIfIdle(t, true)))
    return slept.filter(Boolean).length
  }

  /** `now`: it doesn't matter how long ago it was on screen. */
  private isIdle(tab: Tab, now: boolean): boolean {
    const { wc } = tab
    const url = wc.getURL()
    return maySleep(
      {
        active: this.shown.includes(tab),
        pinned: tab.pinned,
        settled: !tab.pending && isLoadable(url) && !wc.isLoading(),
        playing: tab.audible || (wc.audioMuted && tab.playing),
        capturing: tab.capturing,
        notifies: this.o.notifies(url),
        devtools: wc.isDevToolsOpened(),
        shownAt: tab.shownAt,
      },
      now ? 1 : this.o.sleepAfter(),
      now ? Number.POSITIVE_INFINITY : Date.now(),
    )
  }

  private async sleepIfIdle(tab: Tab, now = false): Promise<boolean> {
    if (tab.asking || !this.isIdle(tab, now)) return false
    tab.asking = true
    const unsaved = await hasUnsavedInput(tab.wc)
    tab.asking = false
    // Asking took a moment: the tab may be closed, or in use again.
    if (unsaved || !this.living.includes(tab) || !this.isIdle(tab, now)) return false
    this.o.onTabReset(tab.id)
    tab.sleep()
    this.wire(tab)
    this.notify()
    return true
  }

  capturing(wc: WebContents): void {
    const tab = this.tabs.find((t) => t.view.webContents === wc)
    if (tab) tab.capturing = true
  }

  /** Close a tab, after asking if its page says there is something to lose. */
  close(id: number): void {
    const tab = this.byId(id)
    if (!tab || tab.leaving) return
    // Chromium lets a page object only after the user did something in it, so the rest can go at once.
    if (!tab.used || tab.pending || tab.gone) {
      this.remove(tab)
      return
    }
    tab.leavingUrl = tab.displayUrl
    // A page that hangs doesn't get to keep its tab.
    tab.leaving = setTimeout(() => this.remove(tab), 1500)
    tab.wc.close({ waitForBeforeUnload: true })
  }

  /** The page has something to lose, and stays until the user says otherwise. */
  private async askToLeave(tab: Tab): Promise<void> {
    if (tab.askingToLeave) return
    tab.askingToLeave = true
    const closing = tab.leaving !== null
    if (tab.leaving) clearTimeout(tab.leaving)
    const again = Date.now() - tab.askedAt < 3000 ? tab.again : null
    this.activate(tab.id)
    const answer = await this.o.ask({
      icon: 'leave',
      title: 'Leave this page?',
      detail: 'What you changed here may not be saved.',
      buttons: [{ label: 'Stay' }, { label: 'Leave', look: 'main' }],
    })
    tab.askingToLeave = false
    tab.leaving = null
    if (answer !== 1 || tab.gone || !this.tabs.includes(tab)) {
      tab.leavingUrl = ''
      return
    }
    if (closing) return this.remove(tab)
    // Should it not get away by itself, then the next try within this time will do.
    tab.mayLeave = true
    // One still running from an earlier page would end this too soon, and the question would come twice.
    clearTimeout(tab.mayLeaveTimer)
    tab.mayLeaveTimer = setTimeout(() => {
      tab.mayLeave = false
    }, 5000)
    if (again) again()
    else await navigateAgain(tab.wc)
  }

  /** Does something that goes to another page, and remembers it for in case the page objects. */
  private go(tab: Tab, run: () => void): void {
    tab.again = run
    tab.askedAt = Date.now()
    run()
  }

  private remove(tab: Tab): void {
    const i = this.tabs.indexOf(tab)
    if (i < 0 || this.o.win.isDestroyed()) return
    if (tab.leaving) clearTimeout(tab.leaving)
    // A page that closed itself is already gone, and has no address any more.
    const alive = !tab.gone
    const url = tab.leavingUrl || (alive ? tab.displayUrl : '')
    if (url && isLoadable(url)) {
      this.closed.push(url)
      if (this.closed.length > MAX_CLOSED) this.closed.shift()
    }
    const { id } = tab
    const partner = this.partnerOf(id)
    this.splits = this.splits.filter((s) => s.left !== id && s.right !== id)
    this.tabs.splice(i, 1)
    if (this.activeId === id) {
      this.activeId = null
      const next =
        this.byId(partner) ?? this.byId(tab.opener) ?? this.tabs[Math.min(i, this.tabs.length - 1)]
      if (next) this.activate(next.id)
      else this.show()
    } else if (this.shown.includes(tab)) this.show()
    this.arrange()
    this.o.onTabReset(id)
    if (alive) tab.wc.close()
    if (this.tabs.length === 0) this.o.win.close()
    else this.notify()
  }

  /** A page wants to open a link in another program. */
  async openExternal(wc: WebContents, url: string): Promise<void> {
    const tab = this.tabs.find((t) => t.wc === wc)
    // Only what the user is looking at may ask, and after a no only once they use the page again.
    if (tab?.external !== 'may ask' || !this.shown.includes(tab) || !isExternal(url)) return
    tab.external = 'asking'
    const from = URL.parse(wc.getURL())?.host || 'This page'
    const opened = url.toLowerCase().startsWith('mailto:')
      ? await this.writeMail(tab, from, url)
      : await openExternal(this.o.ask, from, url)
    tab.external = opened ? 'may ask' : 'refused'
  }

  /** Opens a mailto: link where the user has their mail. Returns whether the page may do so again. */
  private async writeMail(tab: Tab, from: string, url: string): Promise<boolean> {
    const hasProgram = isMailProgram(programFor(url))
    const { mailApp } = this.o.settings.get()
    let choice = mailApp
    if (choice === 'program' && hasProgram) return openExternal(this.o.ask, from, url)
    if (!isWebmail(choice)) {
      const options: MailApp[] = [...(Object.keys(WEBMAIL) as Webmail[])]
      if (hasProgram) options.push('program')
      const answer = await this.o.ask({
        icon: 'mail',
        title: 'Where do you write email?',
        detail: `${from} wants to start a message to ${url.slice(7).split('?')[0] || 'someone'}. Boogle remembers your choice; you can change it in Settings.`,
        buttons: [
          { label: 'Cancel' },
          ...options.map((o) => ({
            label: isWebmail(o) ? WEBMAIL[o] : 'Mail program on this computer',
          })),
        ],
      })
      const chosen = options[answer - 1]
      if (!chosen) return false
      this.o.settings.update({ mailApp: chosen })
      choice = chosen
    }
    if (isWebmail(choice))
      this.create(composeUrl(choice, url), {
        index: this.indexAfter(tab),
        group: tab.group,
        opener: tab.id,
      })
    else await launch(url)
    // No question comes before the next one, so the page has to be used first.
    return false
  }

  /** Window is going away: release every page. */
  destroyAll(): void {
    if (this.countTimer) clearTimeout(this.countTimer)
    const { tabs } = this
    // First, or each page that goes would be handled as a tab that closes.
    this.tabs = []
    for (const t of tabs) {
      if (t.leaving) clearTimeout(t.leaving)
      if (!t.gone) t.wc.close()
    }
    this.shown = []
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
    this.create(t.displayUrl || undefined, { index: this.indexAfter(t), group: t.group })
  }

  /** Put a tab in front of another one, or at the end, and in a group or none. */
  place(id: number, before: number | null, group: number | null): void {
    const tab = this.byId(id)
    if (!tab || before === id) return
    tab.group = !tab.pinned && this.groups.some((g) => g.id === group) ? group : null
    this.insert([tab], before)
  }

  placeGroup(group: number, before: number | null): void {
    const own = this.tabs.filter((t) => t.group === group)
    if (own.length && !own.some((t) => t.id === before)) this.insert(own, before)
  }

  private insert(moved: Tab[], before: number | null): void {
    const rest = this.tabs.filter((t) => !moved.includes(t))
    const at = rest.findIndex((t) => t.id === before)
    rest.splice(at < 0 ? rest.length : at, 0, ...moved)
    this.tabs = rest
    // Pinned tabs stay in front, and groups together.
    this.arrange()
  }

  pin(id: number, pinned: boolean): void {
    const tab = this.tabs.find((t) => t.id === id)
    if (!tab || tab.pinned === pinned) return
    tab.pinned = pinned
    this.place(id, pinned ? (this.tabs.find((t) => t !== tab)?.id ?? null) : null, null)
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
    this.go(tab, () => void tab.wc.loadURL(url).catch(() => {}))
    if (!isNewTab(url)) tab.wc.focus()
  }

  nav(action: NavAction, homeUrl: string): void {
    const tab = this.active
    if (!tab) return
    const wc = tab.wc
    switch (action) {
      case 'back':
        if (wc.navigationHistory.canGoBack()) this.go(tab, () => wc.navigationHistory.goBack())
        break
      case 'forward':
        if (wc.navigationHistory.canGoForward())
          this.go(tab, () => wc.navigationHistory.goForward())
        break
      case 'reload':
      case 'hardReload': {
        // On an error page, "reload" retries the page that failed.
        const failed = failedUrlOf(wc.getURL())
        if (failed) this.navigate(failed)
        else this.go(tab, () => (action === 'reload' ? wc.reload() : wc.reloadIgnoringCache()))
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
    const tab = this.active
    const nav = tab?.wc.navigationHistory
    if (tab && nav && index >= 0 && index < nav.length()) this.go(tab, () => nav.goToIndex(index))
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

  /** Put the pages on screen back on top of the window (after the chrome UI was raised for a popover). */
  raiseShown(): void {
    for (const tab of this.shown) this.o.win.contentView.addChildView(tab.view)
  }

  /** Recolour the internal pages that are open. */
  restyle(css: string): void {
    for (const { wc } of this.living)
      if (wc.getURL().startsWith('boogle://')) void wc.insertCSS(css).catch(() => {})
  }

  /**
   * A setting changed: load the internal pages again that were filled in with the old ones. A settings
   * page on screen is left alone, as it may be the one saving the change; it loads again by itself.
   */
  refreshInternal(newTabs: boolean): void {
    for (const tab of this.living) {
      const url = tab.wc.getURL()
      if (
        (newTabs && url.startsWith(NEWTAB_URL)) ||
        (url.startsWith('boogle://settings') && !this.shown.includes(tab))
      )
        tab.wc.reload()
    }
  }

  /** The user's own CSS for the site, if there is any, in place of what was there. */
  private async styleSite(tab: Tab): Promise<void> {
    const { wc } = tab
    const css = this.o.siteCss.get(wc.getURL())
    const run = ++tab.styleRun
    const key = css ? await wc.insertCSS(css).catch(() => '') : ''
    if (wc.isDestroyed() || tab.wc !== wc) return
    const old = tab.styleRun === run ? tab.styleKey : key
    if (tab.styleRun === run) tab.styleKey = key
    if (old) await wc.removeInsertedCSS(old).catch(() => {})
  }

  /** The CSS of a site was changed. */
  restyleSite(url: string): void {
    for (const tab of this.living)
      if (!tab.pending && siteHost(tab.wc.getURL()) === siteHost(url)) void this.styleSite(tab)
  }

  devtools(): void {
    this.active?.wc.toggleDevTools()
  }

  layout(): void {
    const { radius, ...card } = this.o.bounds()
    const split = this.splitOf(this.activeId)
    const cards = split ? splitCards(card, split.ratio) : [card]
    // A video that fills the screen does so alone.
    const filling = this.shown.find((t) => t.filling)
    this.shown.forEach((tab, i) => {
      tab.view.setVisible(!filling || filling === tab)
      tab.view.setBounds(filling === tab ? card : (cards[i] ?? card))
      tab.view.setBorderRadius(radius)
    })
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
    // Using the other page of a split makes it the active one.
    const show = () => {
      if (tab.wc === wc && tab.id !== this.activeId && this.shown.includes(tab)) this.setActive(tab)
    }
    wc.on('focus', show)
    wc.on('input-event', (_e, input) => {
      if (input.type === 'mouseDown') show()
      if (/^(mouseDown|rawKeyDown|keyDown|char|touchStart|gestureTap)$/.test(input.type)) {
        tab.used = true
        if (tab.external === 'refused') tab.external = 'may ask'
      }
    })
    wc.on('will-prevent-unload', (e) => {
      if (tab.mayLeave) e.preventDefault()
      else void this.askToLeave(tab)
    })
    // window.close(), or the end of close().
    wc.on('destroyed', () => {
      const now: WebContents | undefined = tab.view.webContents
      if (!now || now === wc) this.remove(tab)
    })
    const fill = (on: boolean) => () => {
      tab.filling = on
      this.layout()
    }
    wc.on('enter-html-full-screen', fill(true))
    wc.on('leave-html-full-screen', fill(false))
    wc.on('did-start-loading', changed)
    wc.on('did-stop-loading', () => {
      changed()
      void this.checkReadable(tab)
      // Once the page has had a moment to draw itself.
      clearTimeout(tab.pictureTimer)
      if (!this.o.settings.get().tabPreviews) return
      tab.pictureTimer = setTimeout(() => {
        if (this.shown.includes(tab)) void this.takePicture(tab)
      }, 700)
    })
    wc.on('did-navigate-in-page', (_e, url, isMainFrame) => {
      if (isMainFrame && isLoadable(url)) this.o.history?.add(url, wc.getTitle())
      changed()
    })
    wc.on('did-navigate', (_e, url, status) => {
      if (isLoadable(url) && status < 400 && !tab.waking) this.o.history?.add(url)
      tab.waking = false
      tab.capturing = false
      tab.used = false
      tab.mayLeave = false
      tab.again = null
      tab.picture = null
      if (tab.external === 'refused') tab.external = 'may ask'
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
      tab.styleKey = ''
      void this.styleSite(tab)
      this.o.onTabReset(tab.id)
      this.applyRememberedZoom(tab)
      changed()
    })
    wc.on('dom-ready', () => {
      if (isLoadable(wc.getURL())) void noteNavigations(wc)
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
      void this.openExternal(wc, url)
    })
    wc.on('will-redirect', (e, url) => {
      if (isLoadable(url) || isInternalPage(wc.getURL())) return
      e.preventDefault()
      void this.openExternal(wc, url)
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
    // Pages never create windows: popups and target=_blank become tabs. The two pages stay connected,
    // which signing in through a popup depends on.
    wc.setWindowOpenHandler(({ url, disposition }) => {
      if (!isLoadable(url) && url !== '' && url !== 'about:blank') {
        void this.openExternal(wc, url)
        return { action: 'deny' }
      }
      return {
        action: 'allow',
        outlivesOpener: true,
        createWindow: (options) => {
          // Missing when the link was opened by a modifier or middle click.
          const { webContents: guest } = options as { webContents?: WebContents }
          return this.create(url || undefined, {
            activate: disposition !== 'background-tab',
            index: this.indexAfter(tab),
            group: tab.group,
            opener: tab.id,
            guest,
          }).wc
        },
      }
    })
    wc.on('context-menu', (_e, params) =>
      showContextMenu(wc, params, {
        win: this.o.win,
        searchUrl: this.o.searchUrl,
        extra: this.o.extensions?.menuItems(wc, params) ?? [],
        openTab: (url, activate) =>
          this.create(url, { activate, index: this.indexAfter(tab), group: tab.group }),
        openSplit: (url) => this.split(undefined, url),
        screenshot: (at) => this.o.onCommand({ type: 'screenshot', at }, 'page'),
        saveImage: (url) => this.o.saveAs(wc, url, params.frameURL || params.pageURL),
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

  /** An empty new tab is used itself; otherwise the page opens here or beside the tab it came from. */
  openDropped(url: string, here: boolean): void {
    const tab = this.active
    if (tab && (here || !tab.displayUrl)) this.navigate(url)
    else if (tab)
      this.create(url, { index: this.indexAfter(tab), group: tab.group, opener: tab.id })
    else this.create(url)
  }

  private indexAfter(tab: Tab): number {
    return this.tabs.indexOf(tab) + 1
  }
}
