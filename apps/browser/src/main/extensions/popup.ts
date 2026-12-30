import { BaseWindow, type Session, WebContentsView } from 'electron'
import { CARD_RADIUS, popupBounds } from '../layout'

export interface PopupOptions {
  win: BaseWindow
  session: Session
  extensionId: string
  url: string
  /** Right edge of the button it belongs to, in window coordinates. */
  right: number
  /** Open upwards. */
  up: boolean
  openTab: (url: string) => void
  onClosed: () => void
}

/** An extension's popup, drawn inside the window as a card over the page. */
export class ExtensionPopup {
  readonly extensionId: string
  private readonly view: WebContentsView
  private closed = false
  private shown = false

  constructor(private readonly o: PopupOptions) {
    this.extensionId = o.extensionId
    this.view = new WebContentsView({
      webPreferences: {
        session: o.session,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        enablePreferredSizeMode: true,
      },
    })
    this.view.setBorderRadius(CARD_RADIUS)
    this.view.setBackgroundColor('#ffffffff')
    // Until the page has told us its size, keep it just outside the window.
    const [outside = 0] = o.win.getContentSize()
    this.view.setBounds({ x: outside, y: 0, width: 25, height: 25 })
    o.win.contentView.addChildView(this.view)

    const wc = this.view.webContents
    const own = `chrome-extension://${o.extensionId}/`
    wc.on('preferred-size-changed', (_e, size) => {
      if (this.closed) return
      this.place(size)
      if (!this.shown) wc.focus()
      this.shown = true
    })
    wc.on('will-navigate', (e, url) => {
      if (!url.startsWith(own)) e.preventDefault()
    })
    wc.setWindowOpenHandler(({ url }) => {
      o.openTab(url)
      return { action: 'deny' }
    })
    wc.on('before-input-event', (e, input) => {
      if (input.type !== 'keyDown' || input.key !== 'Escape') return
      e.preventDefault()
      this.close()
    })
    wc.on('blur', () => {
      // Going to another program (to fetch a code, say) keeps the popup; clicking elsewhere in
      // boogle closes it. The window's own focus is only up to date a moment later.
      setTimeout(() => {
        if (this.closed || wc.isDestroyed() || wc.isFocused() || wc.isDevToolsOpened()) return
        if (BaseWindow.getAllWindows().some((w) => w.isFocused())) this.close()
      }, 50)
    })
    // window.close() from the popup itself.
    wc.on('destroyed', () => this.close())
    wc.loadURL(o.url).catch(() => this.close())
  }

  private place(size: { width: number; height: number }): void {
    const [width = 0, height = 0] = this.o.win.getContentSize()
    this.view.setBounds(popupBounds({ width, height }, size, this.o.right, this.o.up))
  }

  /** Back on top, after the views below it changed places. */
  raise(): void {
    if (!this.closed) this.o.win.contentView.addChildView(this.view)
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    if (!this.o.win.isDestroyed()) this.o.win.contentView.removeChildView(this.view)
    // Not from inside one of its own events.
    setImmediate(() => {
      const wc = this.view.webContents
      if (wc && !wc.isDestroyed()) wc.close()
    })
    this.o.onClosed()
  }
}
