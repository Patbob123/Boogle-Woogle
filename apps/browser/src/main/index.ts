import { join } from 'node:path'
import {
  Channel,
  DownloadAction,
  NavAction,
  NavigateRequest,
  TabAction,
  WindowControl,
  type WindowLayout,
} from '@boogle/protocol'
import { app, BaseWindow, type IpcMainEvent, ipcMain, session, WebContentsView } from 'electron'
import { DownloadManager } from './downloads/download-manager'
import { CARD_RADIUS, pageBounds } from './layout'
import { handleNewTabScheme, registerNewTabScheme } from './newtab'
import type { Command } from './tabs/shortcuts'
import { TabManager } from './tabs/tab-manager'
import { NEWTAB_URL, resolveInput } from './url'

// Run natively on Wayland when available, X11 otherwise.
app.commandLine.appendSwitch('ozone-platform-hint', 'auto')

const HOME_URL = NEWTAB_URL

registerNewTabScheme()

let win: BaseWindow
let chrome: WebContentsView
let tabs: TabManager
let downloads: DownloadManager

/** Every IPC handler goes through this: only the top frame of the chrome UI may talk to main. */
function fromChrome(event: IpcMainEvent): boolean {
  return (
    !chrome.webContents.isDestroyed() &&
    event.sender === chrome.webContents &&
    event.senderFrame === chrome.webContents.mainFrame
  )
}

function layoutViews(): void {
  const [width = 0, height = 0] = win.getContentSize()
  chrome.setBounds({ x: 0, y: 0, width, height })
  tabs.layout()
}

function sendLayout(): void {
  const layout: WindowLayout = { fullscreen: win.isFullScreen(), maximized: win.isMaximized() }
  chrome.webContents.send(Channel.layout, layout)
}

function runCommand(c: Command): void {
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
      tabs.nav(c.action, HOME_URL)
      break
    case 'focusOmnibox':
      chrome.webContents.focus()
      chrome.webContents.send(Channel.focusOmnibox)
      break
    case 'fullscreen':
      win.setFullScreen(!win.isFullScreen())
      break
    case 'devtools':
      tabs.devtools()
      break
  }
}

function createWindow(): void {
  win = new BaseWindow({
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
  chrome = new WebContentsView({
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  })
  chrome.setBackgroundColor('#00000000')
  win.contentView.addChildView(chrome)

  downloads = new DownloadManager((list) => {
    if (!chrome.webContents.isDestroyed()) chrome.webContents.send(Channel.downloadsState, list)
  })
  downloads.attach(session.defaultSession)

  tabs = new TabManager({
    win,
    bounds: () => {
      const [w = 0, h = 0] = win.getContentSize()
      const fullscreen = win.isFullScreen()
      return { ...pageBounds(w, h, fullscreen), radius: fullscreen ? 0 : CARD_RADIUS }
    },
    onChange: (state) => {
      if (!chrome.webContents.isDestroyed()) chrome.webContents.send(Channel.tabsState, state)
    },
    onCommand: (c) => runCommand(c),
    onBlankActive: () => runCommand({ type: 'focusOmnibox' }),
  })

  // The chrome UI never navigates and never opens windows.
  chrome.webContents.on('will-navigate', (e) => e.preventDefault())
  chrome.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  chrome.webContents.on('before-input-event', (e, input) => tabs.handleInput(e, input, 'chrome'))

  const onWindowChange = () => {
    layoutViews()
    sendLayout()
  }
  win.on('resize', layoutViews)
  win.on('maximize', onWindowChange)
  win.on('unmaximize', onWindowChange)
  win.on('enter-full-screen', onWindowChange)
  win.on('leave-full-screen', onWindowChange)
  win.on('closed', () => app.quit())

  chrome.webContents.on('did-finish-load', () => {
    sendLayout()
    chrome.webContents.send(Channel.tabsState, tabs.state())
    chrome.webContents.send(Channel.downloadsState, downloads.list())
  })

  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl) void chrome.webContents.loadURL(devUrl)
  else void chrome.webContents.loadFile(join(import.meta.dirname, '../renderer/index.html'))

  tabs.create()
  layoutViews()
}

ipcMain.on(Channel.navigate, (event, payload: unknown) => {
  if (!fromChrome(event)) return
  const parsed = NavigateRequest.safeParse(payload)
  if (!parsed.success) return
  const url = resolveInput(parsed.data.url)
  if (url) tabs.navigate(url)
})

ipcMain.on(Channel.tabAction, (event, payload: unknown) => {
  if (!fromChrome(event)) return
  const parsed = TabAction.safeParse(payload)
  if (!parsed.success) return
  const a = parsed.data
  switch (a.type) {
    case 'new':
      tabs.create()
      break
    case 'close':
      tabs.close(a.id)
      break
    case 'activate':
      tabs.activate(a.id)
      break
    case 'move':
      tabs.move(a.id, a.index)
      break
    case 'pin':
      tabs.pin(a.id, a.pinned)
      break
    case 'duplicate':
      tabs.duplicate(a.id)
      break
    case 'mute':
      tabs.mute(a.id, a.muted)
      break
    case 'closeOthers':
      tabs.closeOthers(a.id)
      break
    case 'reopen':
      tabs.reopen()
      break
  }
})

ipcMain.on(Channel.navAction, (event, payload: unknown) => {
  if (!fromChrome(event)) return
  const parsed = NavAction.safeParse(payload)
  if (parsed.success) tabs.nav(parsed.data, HOME_URL)
})

ipcMain.on(Channel.overlay, (event, open: unknown) => {
  if (!fromChrome(event) || typeof open !== 'boolean') return
  // Raise the (transparent) chrome UI over the page so popovers can draw there and catch outside clicks.
  win.contentView.addChildView(chrome)
  if (!open) tabs.raiseActive()
})

ipcMain.on(Channel.downloadAction, (event, payload: unknown) => {
  if (!fromChrome(event)) return
  const parsed = DownloadAction.safeParse(payload)
  if (parsed.success) downloads.act(parsed.data)
})

ipcMain.on(Channel.windowControl, (event, payload: unknown) => {
  if (!fromChrome(event)) return
  const parsed = WindowControl.safeParse(payload)
  if (!parsed.success) return
  if (parsed.data === 'minimize') win.minimize()
  else if (parsed.data === 'maximize') win.isMaximized() ? win.unmaximize() : win.maximize()
  else win.close()
})

app.whenReady().then(() => {
  // Look like stock Chrome so sites that reject "embedded browsers" don't (details in phase 2).
  const ses = session.defaultSession
  ses.setUserAgent(ses.getUserAgent().replace(/\s(Electron|boogle)\/\S+/gi, ''))
  handleNewTabScheme()
  createWindow()
})

app.on('window-all-closed', () => app.quit())
