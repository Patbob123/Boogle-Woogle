import { join } from 'node:path'
import {
  Channel,
  NavigateRequest,
  type TabState,
  WindowControl,
  type WindowLayout,
} from '@boogle/protocol'
import { app, BaseWindow, type IpcMainEvent, ipcMain, session, WebContentsView } from 'electron'
import { CARD_RADIUS, pageBounds } from './layout'
import { isLoadable, resolveInput } from './url'

// Run natively on Wayland when available, X11 otherwise.
app.commandLine.appendSwitch('ozone-platform-hint', 'auto')

const START_URL = 'https://duckduckgo.com'

let win: BaseWindow
let chrome: WebContentsView
let page: WebContentsView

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
  page.setBounds(pageBounds(width, height, win.isFullScreen()))
  page.setBorderRadius(win.isFullScreen() || win.isMaximized() ? 0 : CARD_RADIUS)
}

function sendLayout(): void {
  const layout: WindowLayout = { fullscreen: win.isFullScreen(), maximized: win.isMaximized() }
  chrome.webContents.send(Channel.layout, layout)
}

function sendState(): void {
  const wc = page.webContents
  const state: TabState = {
    url: wc.getURL(),
    title: wc.getTitle(),
    loading: wc.isLoading(),
    canGoBack: wc.navigationHistory.canGoBack(),
    canGoForward: wc.navigationHistory.canGoForward(),
  }
  chrome.webContents.send(Channel.state, state)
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

  // Page card: untrusted web content. No preload, fully sandboxed.
  page = new WebContentsView({
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false },
  })
  page.setBackgroundColor('#ffffffff')

  win.contentView.addChildView(chrome)
  win.contentView.addChildView(page)

  // The chrome UI never navigates and never opens windows.
  chrome.webContents.on('will-navigate', (e) => e.preventDefault())
  chrome.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  // Pages may only load http(s). Popups load in this view until tabs exist (phase 1).
  const wc = page.webContents
  wc.on('will-navigate', (e, url) => {
    if (!isLoadable(url)) e.preventDefault()
  })
  wc.setWindowOpenHandler(({ url }) => {
    if (isLoadable(url)) void wc.loadURL(url)
    return { action: 'deny' }
  })
  wc.on('did-start-loading', sendState)
  wc.on('did-stop-loading', sendState)
  wc.on('did-navigate', sendState)
  wc.on('did-navigate-in-page', sendState)
  wc.on('page-title-updated', sendState)

  win.on('resize', layoutViews)
  const onWindowChange = () => {
    layoutViews()
    sendLayout()
  }
  win.on('maximize', onWindowChange)
  win.on('unmaximize', onWindowChange)
  win.on('enter-full-screen', onWindowChange)
  win.on('leave-full-screen', onWindowChange)
  win.on('closed', () => app.quit())

  chrome.webContents.on('did-finish-load', () => {
    sendLayout()
    sendState()
  })

  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl) void chrome.webContents.loadURL(devUrl)
  else void chrome.webContents.loadFile(join(import.meta.dirname, '../renderer/index.html'))
  void wc.loadURL(START_URL)

  layoutViews()
}

ipcMain.on(Channel.navigate, (event, payload: unknown) => {
  if (!fromChrome(event)) return
  const parsed = NavigateRequest.safeParse(payload)
  if (!parsed.success) return
  const url = resolveInput(parsed.data.url)
  if (url) void page.webContents.loadURL(url)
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
  createWindow()
})

app.on('window-all-closed', () => app.quit())
