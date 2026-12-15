import type { NavAction, TabInfo, TabsState } from '@boogle/protocol'
import type { Input } from 'electron'
import { type BaseWindow, WebContentsView } from 'electron'
import { showContextMenu } from '../context-menu'
import type { Bounds } from '../layout'
import { isLoadable, isNewTab, isTabUrl, NEWTAB_URL } from '../url'
import { type Command, shortcutFor } from './shortcuts'

const BLANK_BG = '#120c1c'
const MAX_CLOSED = 20

const CRASH_PAGE = `data:text/html;charset=utf-8,${encodeURIComponent(
  `<!doctype html><meta charset=utf-8><title>Tab crashed</title>
<body style="font:15px system-ui;background:#120c1c;color:#e8d9f0;display:grid;place-items:center;height:100vh;margin:0">
<div style="text-align:center"><h2 style="font-weight:500">This tab crashed</h2><p style="opacity:.6">Press F5 to reload it.</p></div>`,
)}`

class Tab {
  readonly view: WebContentsView
  title = ''
  favicon: string | null = null
  audible = false
  pinned = false
  crashed = false
  /** URL to restore if the tab crashes (the crash page replaces the real URL). */
  lastUrl = ''

  constructor(readonly id: number) {
    this.view = new WebContentsView({
      // Untrusted content: sandboxed, isolated, no preload.
      webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
    })
    this.view.setBackgroundColor(BLANK_BG)
  }

  get wc() {
    return this.view.webContents
  }

  info(): TabInfo {
    const real = this.crashed ? this.lastUrl : this.wc.getURL()
    const url = isNewTab(real) ? '' : real
    return {
      id: this.id,
      title: this.title || this.wc.getTitle() || '',
      url,
      favicon: this.favicon,
      loading: this.wc.isLoading(),
      audible: this.audible,
      muted: this.wc.audioMuted,
      pinned: this.pinned,
    }
  }
}

export interface TabManagerOptions {
  win: BaseWindow
  /** Where the page card goes, in window coordinates. */
  bounds: () => Bounds & { radius: number }
  onChange: (state: TabsState) => void
  onCommand: (command: Command, source: 'page' | 'chrome') => void
  onBlankActive: () => void
}

/**
 * Owns every tab. Each tab is one WebContentsView; only the active one is attached to the window,
 * so background tabs cost no compositing.
 */
export class TabManager {
  private tabs: Tab[] = []
  private activeId: number | null = null
  private nextId = 1
  private closed: string[] = []
  private notifyTimer: NodeJS.Timeout | null = null

  constructor(private readonly o: TabManagerOptions) {}

  get active(): Tab | undefined {
    return this.tabs.find((t) => t.id === this.activeId)
  }

  state(): TabsState {
    const nav = this.active?.wc.navigationHistory
    return {
      tabs: this.tabs.map((t) => t.info()),
      activeId: this.activeId,
      canGoBack: !!nav?.canGoBack(),
      canGoForward: !!nav?.canGoForward(),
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

  create(url?: string, opts: { activate?: boolean; index?: number } = {}): Tab {
    const tab = new Tab(this.nextId++)
    this.wire(tab)
    const at = opts.index ?? this.tabs.length
    this.tabs.splice(Math.min(at, this.tabs.length), 0, tab)
    const target = url ?? NEWTAB_URL
    if (isTabUrl(target)) void tab.wc.loadURL(target)
    if (opts.activate ?? true) this.activate(tab.id)
    else this.notify()
    return tab
  }

  activate(id: number): void {
    const next = this.tabs.find((t) => t.id === id)
    if (!next || next.id === this.activeId) return
    const prev = this.active
    if (prev) this.o.win.contentView.removeChildView(prev.view)
    this.activeId = id
    this.o.win.contentView.addChildView(next.view)
    this.layout()
    const current = next.wc.getURL()
    if (current && !isNewTab(current)) next.wc.focus()
    else this.o.onBlankActive()
    this.notify()
  }

  close(id: number): void {
    const i = this.tabs.findIndex((t) => t.id === id)
    const tab = this.tabs[i]
    if (!tab) return
    const url = tab.crashed ? tab.lastUrl : tab.wc.getURL()
    if (url && isLoadable(url)) {
      this.closed.push(url)
      if (this.closed.length > MAX_CLOSED) this.closed.shift()
    }
    this.tabs.splice(i, 1)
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
    const i = this.tabs.indexOf(t)
    this.create(t.crashed ? t.lastUrl : t.wc.getURL(), { index: i + 1 })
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
    tab.crashed = false
    void tab.wc.loadURL(url)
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
      case 'hardReload':
        if (tab.crashed) this.navigate(tab.lastUrl)
        else if (action === 'reload') wc.reload()
        else wc.reloadIgnoringCache()
        break
      case 'stop':
        wc.stop()
        break
      case 'home':
        this.navigate(homeUrl)
        break
    }
  }

  /** Put the active page back on top of the window (after the chrome UI was raised for a popover). */
  raiseActive(): void {
    const tab = this.active
    if (tab) this.o.win.contentView.addChildView(tab.view)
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

  private wire(tab: Tab): void {
    const wc = tab.wc
    const changed = () => this.notify()
    wc.on('did-start-loading', changed)
    wc.on('did-stop-loading', changed)
    wc.on('did-navigate-in-page', changed)
    wc.on('did-navigate', () => {
      tab.favicon = null
      tab.crashed = false
      changed()
    })
    wc.on('page-title-updated', (_e, title) => {
      tab.title = title
      changed()
    })
    wc.on('page-favicon-updated', (_e, favicons) => {
      tab.favicon = favicons.find((f) => /^https?:|^data:image\//.test(f)) ?? null
      changed()
    })
    wc.on('audio-state-changed', (e) => {
      tab.audible = e.audible
      changed()
    })
    wc.on('did-start-navigation', (e) => {
      // Pages expect a white canvas; only the empty new-tab view is tinted.
      if (e.isMainFrame && !isNewTab(e.url)) tab.view.setBackgroundColor('#ffffffff')
    })
    wc.on('will-navigate', (e, url) => {
      if (!isLoadable(url)) e.preventDefault()
    })
    wc.on('render-process-gone', (_e, details) => {
      if (details.reason === 'clean-exit') return
      tab.lastUrl = wc.getURL() || tab.lastUrl
      tab.crashed = true
      void wc.loadURL(CRASH_PAGE)
    })
    wc.on('did-navigate', () => {
      if (!tab.crashed) tab.lastUrl = wc.getURL()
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
