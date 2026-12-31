import {
  type BaseWindow,
  type DesktopCapturerSource,
  desktopCapturer,
  Menu,
  type Session,
  type WebContents,
  webContents,
} from 'electron'

/**
 * Lets pages ask to share a screen or window. On Wayland the desktop shows its own picker, and only what
 * the user chooses there comes back. Elsewhere all of them come back, so the user picks from a menu.
 */
export function attachScreenShare(
  ses: Session,
  windowOf: (wc: WebContents) => BaseWindow | undefined,
  onCapture: (wc: WebContents) => void,
): void {
  ses.setDisplayMediaRequestHandler(async (request, callback) => {
    const wc = request.frame && webContents.fromFrame(request.frame)
    const win = wc && windowOf(wc)
    if (!wc || !win || !request.videoRequested || !request.userGesture) return callback(null)
    const sources = await desktopCapturer
      .getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } })
      .catch(() => [])
    const wayland = process.env.XDG_SESSION_TYPE === 'wayland'
    const video = wayland ? sources[0] : await choose(win, sources)
    // The page may have gone while the user was choosing.
    if (video && !wc.isDestroyed()) onCapture(wc)
    try {
      callback(video ? { video } : null)
    } catch {
      // The frame that asked is no longer there.
    }
  })
}

function choose(
  win: BaseWindow,
  sources: DesktopCapturerSource[],
): Promise<DesktopCapturerSource | undefined> {
  return new Promise((resolve) => {
    Menu.buildFromTemplate([
      { label: 'Share with this page:', enabled: false },
      ...sources.map((s) => ({
        label: s.name.slice(0, 80).replaceAll('&', '&&'),
        click: () => resolve(s),
      })),
    ]).popup({
      window: win,
      // Also runs after a click, whose answer has to win.
      callback: () => setTimeout(() => resolve(undefined), 100),
    })
  })
}
