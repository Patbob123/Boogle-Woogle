import { join } from 'node:path'
import {
  type BookmarksBar,
  Channel,
  type DownloadInfo,
  type ExtensionClick,
  type FindAction,
  type SiteAdblock,
  type SiteInfo,
  type SitePermissionReset,
  type Suggestion,
  type SuggestRequest,
  type WindowLayout,
} from '@boogle/protocol'
import { BaseWindow, Menu, net, session, type WebContents, WebContentsView } from 'electron'
import type { ExtensionHost } from './extensions/host'
import { ExtensionPopup } from './extensions/popup'
import { BOOKMARKS_BAR_HEIGHT, CARD_RADIUS, PROMPT_HEIGHT, pageBounds } from './layout'
import type { PageBlocker } from './net/adblock'
import { originOf, PromptQueue } from './net/permissions'
import { print, savePdf } from './print'
import type { Profile } from './profile'
import type { SavedWindow } from './profile/session'
import type { ArticleStore } from './reader/reader'
import { engineSuggestions, localSuggestions } from './suggest'
import type { Command } from './tabs/shortcuts'
import { TabManager } from './tabs/tab-manager'
import { type Theme, themeCss, themeVars } from './theme'
import { isExtensionPage, isLoadable, NEWTAB_URL, searchUrl } from './url'

export interface WindowDeps {
  profile: Profile
  blocker: PageBlocker
  /** null in private windows. */
  extensions: ExtensionHost | null
  articles: ArticleStore
  theme: () => Theme
  /** Set for a private window: the name of its in-memory session partition. */
  partition?: string
  downloads: () => DownloadInfo[]
  newWindow: (opts?: { private: boolean }) => void
  onClosed: (w: BrowserWindowController) => void
  /** The window is about to close; its tabs still exist. */
  onClosing: (w: BrowserWindowController) => void
  /** Tabs were opened, closed, moved or navigated. */
  onTabsChanged: () => void
}

/** One browser window: a transparent chrome UI view plus the tabs' page views, stacked on top. */
export class BrowserWindowController {
  readonly win: BaseWindow
  readonly chrome: WebContentsView
  readonly tabs: TabManager
  readonly private: boolean
  readonly prompts: PromptQueue
  private shownPrompt: number | null = null
  /** The chrome UI is above the page, because it has something to show there. */
  private overlay = false
  private sentCompact = false
  private popup: ExtensionPopup | null = null
  private lastPopup = { id: '', closedAt: 0 }

  constructor(
    private readonly deps: WindowDeps,
    restore?: SavedWindow,
    url?: string,
  ) {
    this.private = deps.partition !== undefined
    this.win = new BaseWindow({
      width: 1280,
      height: 800,
      minWidth: 480,
      minHeight: 320,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      title: 'Boogle Woogle',
    })

    // Chrome UI: fills the window, transparent, so the frosted tint comes from its own CSS.
    this.chrome = new WebContentsView({
      webPreferences: {
        preload: join(import.meta.dirname, '../preload/index.cjs'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
      },
    })
    this.chrome.setBackgroundColor('#00000000')
    this.win.contentView.addChildView(this.chrome)

    this.prompts = new PromptQueue(deps.profile.permissions, () => this.syncPrompt())
    this.tabs = new TabManager({
      win: this.win,
      partition: deps.partition,
      zoom: deps.profile.zoom,
      blocker: deps.blocker,
      extensions: deps.extensions,
      articles: deps.articles,
      history: this.private ? null : deps.profile.history,
      favicons: deps.profile.favicons,
      isBookmarked: (url) => deps.profile.bookmarks.has(url),
      searchUrl: (q) => searchUrl(q, deps.profile.settings.get().searchEngine),
      attach: (view) => {
        this.win.contentView.addChildView(view)
        if (this.overlay) this.win.contentView.addChildView(this.chrome)
      },
      bounds: () => {
        const [w = 0, h = 0] = this.win.getContentSize()
        const fullscreen = this.win.isFullScreen()
        const extra =
          (deps.profile.settings.get().showBookmarksBar ? BOOKMARKS_BAR_HEIGHT : 0) +
          (this.shownPrompt !== null ? PROMPT_HEIGHT : 0)
        return {
          ...pageBounds(w, h, fullscreen, extra, this.compact),
          radius: fullscreen ? 0 : CARD_RADIUS,
        }
      },
      onChange: (state) => {
        this.send(Channel.tabsState, state)
        deps.onTabsChanged()
        this.syncPrompt()
        this.syncCompact()
      },
      sleepAfter: () => deps.profile.settings.get().sleepAfter,
      notifies: (url) => {
        const origin = originOf(url)
        return !!origin && deps.profile.permissions.get(origin, 'notifications') === true
      },
      onTabReset: (id) => this.prompts.drop(id),
      onFindResult: (r) => this.send(Channel.findResult, r),
      onCommand: (c) => this.runCommand(c),
      onBlankActive: () => this.runCommand({ type: 'focusOmnibox' }),
    })

    // The chrome UI never navigates and never opens windows.
    const wc = this.chrome.webContents
    wc.on('will-navigate', (e) => e.preventDefault())
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    wc.on('before-input-event', (e, input) => this.tabs.handleInput(e, input, 'chrome'))
    wc.on('did-finish-load', () => {
      this.sendLayout()
      this.send(Channel.tabsState, this.tabs.state())
      this.send(Channel.downloadsState, deps.downloads())
      void this.sendButtons()
      this.profileChanged()
      // The first tab was opened before there was an address bar to put the cursor in.
      if (!this.tabs.active?.displayUrl) this.runCommand({ type: 'focusOmnibox' })
    })

    const onWindowChange = () => {
      this.layoutViews()
      this.sendLayout()
    }
    this.win.on('resize', () => this.layoutViews())
    this.win.on('maximize', onWindowChange)
    this.win.on('unmaximize', onWindowChange)
    this.win.on('enter-full-screen', onWindowChange)
    this.win.on('leave-full-screen', onWindowChange)
    this.win.on('close', () => deps.onClosing(this))
    this.win.on('closed', () => {
      this.popup?.close()
      this.tabs.destroyAll()
      if (!wc.isDestroyed()) wc.close()
      deps.onClosed(this)
    })

    const devUrl = process.env.ELECTRON_RENDERER_URL
    if (devUrl) void wc.loadURL(devUrl)
    else void wc.loadFile(join(import.meta.dirname, '../renderer/index.html'))

    if (restore) this.tabs.restore(restore)
    else this.tabs.create(url)
    this.layoutViews()
  }

  /** Show the active tab's permission prompt, if it has one, and make room for it. */
  private syncPrompt(): void {
    const prompt = this.prompts.current(this.tabs.active?.id ?? null)
    if ((prompt?.id ?? null) === this.shownPrompt) return
    this.shownPrompt = prompt?.id ?? null
    this.send(Channel.permissionPrompt, prompt)
    this.tabs.layout()
    this.syncCompact()
  }

  /**
   * Are the bars hidden right now? Not on the new tab page, which is where you go to use them, and
   * not while a site is waiting for an answer to a permission prompt.
   */
  private get compact(): boolean {
    return (
      this.deps.profile.settings.get().compact &&
      !!this.tabs.active?.displayUrl &&
      this.shownPrompt === null
    )
  }

  private syncCompact(): void {
    if (this.compact === this.sentCompact) return
    this.sendLayout()
    this.tabs.layout()
  }

  // --- extensions ---

  private buttonsAsked = 0

  /** Send the toolbar buttons as they look for the active tab. */
  async sendButtons(): Promise<void> {
    const wc = this.tabs.active?.wc
    if (!this.deps.extensions || !wc) return
    const mine = ++this.buttonsAsked
    const buttons = await this.deps.extensions.buttons(wc)
    if (mine === this.buttonsAsked) this.send(Channel.extensionButtons, buttons)
  }

  clickExtension(c: ExtensionClick): void {
    const wc = this.tabs.active?.wc
    if (!this.deps.extensions || !wc) return
    if (c.button === 'menu') this.deps.extensions.contextMenu(wc, c.id, c.right)
    // Pressing the button already took focus from its open popup and closed it: don't reopen it.
    else if (this.lastPopup.id !== c.id || Date.now() - this.lastPopup.closedAt > 300)
      this.deps.extensions.click(wc, c.id, c.right)
  }

  addStoreExtension(): void {
    void this.deps.extensions?.addFromStore(this.tabs.active?.displayUrl ?? '')
  }

  showPopup(extensionId: string, url: string, right: number): void {
    this.popup?.close()
    const popup = new ExtensionPopup({
      win: this.win,
      session: session.defaultSession,
      extensionId,
      url,
      right,
      openTab: (u) => {
        if (isLoadable(u) || isExtensionPage(u)) this.tabs.create(u)
      },
      onClosed: () => {
        this.lastPopup = { id: extensionId, closedAt: Date.now() }
        if (this.popup === popup) this.popup = null
      },
    })
    this.popup = popup
  }

  siteInfo(): SiteInfo | null {
    const origin = originOf(this.tabs.active?.displayUrl ?? '')
    if (!origin) return null
    const { permissions, settings } = this.deps.profile
    const on = this.deps.blocker.isOn(origin)
    return {
      origin,
      permissions: permissions.forOrigin(origin),
      adblock: !settings.get().blockAds ? 'disabled' : on ? 'on' : 'off',
    }
  }

  setSiteAdblock(req: SiteAdblock): void {
    this.deps.profile.adblock.set(req.origin, req.on)
    this.tabs.nav('reload', NEWTAB_URL)
  }

  resetSitePermission(req: SitePermissionReset): void {
    this.deps.profile.permissions.reset(req.origin, req.kind)
  }

  /** Is this IPC message from the top frame of this window's chrome UI? */
  owns(e: { sender: WebContents; senderFrame?: unknown }): boolean {
    const wc = this.chrome.webContents
    return !wc.isDestroyed() && e.sender === wc && e.senderFrame === wc.mainFrame
  }

  send(channel: string, ...args: unknown[]): void {
    const wc = this.chrome.webContents
    if (!wc.isDestroyed()) wc.send(channel, ...args)
  }

  /** Raise the (transparent) chrome UI over the page so popovers can draw there and catch outside clicks. */
  setOverlay(open: boolean): void {
    this.overlay = open
    this.win.contentView.addChildView(this.chrome)
    if (!open) this.tabs.raiseActive()
    this.popup?.raise()
  }

  /** The theme changed: recolour the chrome UI and the internal pages that are open. */
  themeChanged(): void {
    this.sendLayout()
    this.tabs.restyle(themeCss(this.deps.theme(), true))
  }

  /** Settings or bookmarks changed: redraw what depends on them. */
  profileChanged(): void {
    const { settings, bookmarks } = this.deps.profile
    const bar: BookmarksBar = {
      visible: settings.get().showBookmarksBar,
      items: bookmarks
        .children(null)
        .map((b) => ({ id: b.id, title: b.title, folder: b.url === null })),
    }
    this.send(Channel.bookmarksState, bar)
    this.sendLayout()
    this.tabs.layout()
    this.tabs.notify()
  }

  toggleBookmark(): void {
    const tab = this.tabs.active
    if (tab && isLoadable(tab.displayUrl)) {
      this.deps.profile.bookmarks.toggle(tab.displayUrl, tab.info().title)
    }
  }

  /** A click on the bookmarks bar: open the bookmark, or show the folder as a native menu. */
  openBookmark(id: number): void {
    const { bookmarks } = this.deps.profile
    const node = bookmarks.get(id)
    if (!node) return
    if (node.url !== null) {
      this.tabs.navigate(node.url)
      return
    }
    const build = (parent: number): Electron.MenuItemConstructorOptions[] => {
      const items = bookmarks
        .children(parent)
        .map((b) =>
          b.url === null
            ? { label: b.title, submenu: build(b.id) }
            : { label: b.title, click: () => this.tabs.navigate(b.url as string) },
        )
      return items.length ? items : [{ label: '(empty)', enabled: false }]
    }
    Menu.buildFromTemplate(build(id)).popup({ window: this.win })
  }

  async suggest(req: SuggestRequest): Promise<Suggestion[]> {
    const { profile } = this.deps
    if (req.source === 'local') {
      const s = this.tabs.state()
      return localSuggestions(req.text, s.tabs, s.activeId, profile)
    }
    const { searchSuggestions, searchEngine } = profile.settings.get()
    if (!searchSuggestions || this.private) return []
    return engineSuggestions(req.text, searchEngine, (url, init) => net.fetch(url, init))
  }

  /** The "≡" menu. Native, so it can draw over the page. */
  appMenu(): void {
    const item = (label: string, accelerator: string, c: Command) => ({
      label,
      accelerator,
      registerAccelerator: false,
      click: () => this.runCommand(c),
    })
    Menu.buildFromTemplate([
      item('New tab', 'Ctrl+T', { type: 'newTab' }),
      item('New window', 'Ctrl+N', { type: 'newWindow' }),
      item('New private window', 'Ctrl+Shift+N', { type: 'newPrivateWindow' }),
      { type: 'separator' },
      item('History', 'Ctrl+H', { type: 'openPage', url: 'boogle://history' }),
      item('Bookmarks', 'Ctrl+Shift+O', { type: 'openPage', url: 'boogle://bookmarks' }),
      item('Show or hide bookmarks bar', 'Ctrl+Shift+B', { type: 'bookmarksBar' }),
      item('Compact mode on or off', 'Ctrl+Alt+C', { type: 'compact' }),
      { type: 'separator' },
      item('Reader mode', 'Ctrl+Alt+R', { type: 'reader' }),
      item('Picture in picture', 'Ctrl+Shift+P', { type: 'pip' }),
      item('Print…', 'Ctrl+P', { type: 'print' }),
      { label: 'Save page as PDF…', click: () => this.runCommand({ type: 'savePdf' }) },
      { type: 'separator' },
      item('Cookies and browsing data', 'Ctrl+Shift+Delete', {
        type: 'openPage',
        url: 'boogle://privacy',
      }),
      {
        label: 'Extensions',
        click: () => this.runCommand({ type: 'openPage', url: 'boogle://extensions' }),
      },
      item('Settings', 'Ctrl+,', { type: 'openPage', url: 'boogle://settings' }),
    ]).popup({ window: this.win })
  }

  find(a: FindAction): void {
    if (a.type === 'find') this.tabs.find(a.text, a.forward, a.next)
    else {
      this.tabs.stopFind()
      this.tabs.active?.wc.focus()
    }
  }

  private layoutViews(): void {
    this.popup?.close()
    const [width = 0, height = 0] = this.win.getContentSize()
    this.chrome.setBounds({ x: 0, y: 0, width, height })
    this.tabs.layout()
  }

  private sendLayout(): void {
    this.sentCompact = this.compact
    const layout: WindowLayout = {
      fullscreen: this.win.isFullScreen(),
      maximized: this.win.isMaximized(),
      private: this.private,
      opacity: this.deps.profile.settings.get().windowOpacity,
      compact: this.sentCompact,
      theme: themeVars(this.deps.theme()),
    }
    this.send(Channel.layout, layout)
  }

  runCommand(c: Command): void {
    const tabs = this.tabs
    switch (c.type) {
      case 'newTab':
        tabs.create()
        break
      case 'closeTab': {
        const id = tabs.active?.id
        if (id !== undefined) tabs.close(id)
        break
      }
      case 'reopenTab':
        tabs.reopen()
        break
      case 'nextTab':
        tabs.step(1)
        break
      case 'prevTab':
        tabs.step(-1)
        break
      case 'gotoTab':
        tabs.goto(c.n)
        break
      case 'nav':
        tabs.nav(c.action, NEWTAB_URL)
        break
      case 'focusOmnibox':
        this.chrome.webContents.focus()
        this.send(Channel.focusOmnibox)
        break
      case 'find':
        this.chrome.webContents.focus()
        this.send(Channel.findOpen)
        break
      case 'zoom':
        if (c.action === 'reset') tabs.nav('zoomReset', NEWTAB_URL)
        else tabs.zoomBy(c.action === 'in' ? 1 : -1)
        break
      case 'fullscreen':
        this.win.setFullScreen(!this.win.isFullScreen())
        break
      case 'devtools':
        tabs.devtools()
        break
      case 'newWindow':
        this.deps.newWindow()
        break
      case 'newPrivateWindow':
        this.deps.newWindow({ private: true })
        break
      case 'compact': {
        const { settings } = this.deps.profile
        settings.update({ compact: !settings.get().compact })
        break
      }
      case 'reader':
        void tabs.toggleReader()
        break
      case 'pip':
        void tabs.pip()
        break
      case 'print':
        if (tabs.active) void print(tabs.active.wc, this.win)
        break
      case 'savePdf':
        if (tabs.active) void savePdf(tabs.active.wc, this.win)
        break
      case 'openPage':
        tabs.create(c.url)
        break
      case 'bookmark':
        this.toggleBookmark()
        break
      case 'bookmarksBar': {
        const { settings } = this.deps.profile
        settings.update({ showBookmarksBar: !settings.get().showBookmarksBar })
        break
      }
    }
  }
}
