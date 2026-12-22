import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ExtensionButton } from '@boogle/protocol'
import {
  type BaseWindow,
  type ContextMenuParams,
  dialog,
  type Extension,
  type MenuItem,
  type Session,
  type WebContents,
} from 'electron'
import { ElectronChromeExtensions } from 'electron-chrome-extensions'
import { badgeColor, describeAccess, summarizeManifest } from './describe'
import type { ExtensionRow, ExtensionStore } from './store'

/** What extensions may ask of the browser; implemented on top of the windows. */
export interface BrowserHooks {
  createTab(url: string | undefined, active: boolean, windowId?: number): [WebContents, BaseWindow]
  selectTab(wc: WebContents): void
  closeTab(wc: WebContents): void
  createWindow(url: string | undefined): BaseWindow
  showPopup(win: BaseWindow, extensionId: string, url: string, right: number): void
  /** Toolbar buttons changed: badge, icon, title, or which tab they are about. */
  buttonsChanged(): void
}

interface ClickDetails {
  extensionId: string
  tabId: number
  anchorRect: { x: number; y: number; width: number; height: number }
}

interface ActionState {
  title?: string
  text?: string
  color?: unknown
}

/**
 * The library's toolbar half. It isn't public API (the library wants to draw the buttons itself, and
 * popups as separate windows, which Wayland won't let an app position), so the version is pinned and
 * everything we touch is listed here.
 */
interface BrowserActionApi {
  getState(): { actions: ({ id: string; tabs: Record<string, ActionState> } & ActionState)[] }
  getPopupUrl(extensionId: string, tabId: number): string | undefined
  handleCRXRequest(request: { url: string }): Response
  activateClick(details: ClickDetails): void
  activateContextMenu(details: ClickDetails): void
  observers: Set<{ isDestroyed(): boolean; send(): void }>
}

/** Chrome extensions for the normal profile. Private windows have none. */
export class ExtensionHost {
  private readonly lib: ElectronChromeExtensions
  private readonly action: BrowserActionApi
  /** Set while we report a tab, because the library "activates" every tab it is told about. */
  private reporting = false
  private readonly errors = new Map<string, string>()

  constructor(
    private readonly ses: Session,
    private readonly store: ExtensionStore,
    hooks: BrowserHooks,
  ) {
    this.lib = new ElectronChromeExtensions({
      session: ses,
      createTab: async (d) => hooks.createTab(d.url, d.active !== false, d.windowId),
      selectTab: (wc) => {
        if (!this.reporting) hooks.selectTab(wc)
      },
      removeTab: (wc) => hooks.closeTab(wc),
      createWindow: async (d) => hooks.createWindow(Array.isArray(d.url) ? d.url[0] : d.url),
      // Also called for a window that has just closed.
      removeWindow: (win) => {
        if (!win.isDestroyed()) win.close()
      },
      requestPermissions: (ext, p) =>
        this.confirm(
          `Give “${ext.name}” more access?`,
          describeAccess(p.permissions ?? [], p.origins ?? []),
          p.permissions ?? [],
        ),
    })
    this.keepPreloadOutOfPages()

    this.action = (
      this.lib as unknown as { api: { browserAction: BrowserActionApi } }
    ).api.browserAction
    this.action.observers.add({ isDestroyed: () => false, send: () => hooks.buttonsChanged() })
    // Both a click on a button and chrome.action.openPopup() end up here.
    const passOn = this.action.activateClick.bind(this.action)
    this.action.activateClick = (d) => {
      const wc = this.tab(d.tabId)
      const url = wc && this.action.getPopupUrl(d.extensionId, wc.id)
      const win = wc && this.windows.get(wc)
      if (url && win) hooks.showPopup(win, d.extensionId, url, d.anchorRect.x + d.anchorRect.width)
      else passOn(d)
    }
  }

  /**
   * The library's preload only acts on extension pages, but it is registered for every page.
   * Register it again for extension pages alone: web pages never get a preload.
   */
  private keepPreloadOutOfPages(): void {
    const mine = this.ses.getPreloadScripts().find((s) => s.id === 'crx-mv2-preload')
    if (!mine) throw new Error('electron-chrome-extensions registers its preload differently now')
    this.ses.unregisterPreloadScript(mine.id)
    this.ses.registerPreloadScript({
      id: mine.id,
      type: 'frame',
      filePath: mine.filePath,
      matches: ['chrome-extension://*/*'],
    })
  }

  // --- tabs ---

  private readonly windows = new Map<WebContents, BaseWindow>()

  private tab(id: number): WebContents | undefined {
    for (const wc of this.windows.keys()) if (!wc.isDestroyed() && wc.id === id) return wc
    return undefined
  }

  addTab(wc: WebContents, win: BaseWindow): void {
    this.windows.set(wc, win)
    wc.once('destroyed', () => this.windows.delete(wc))
    this.report(() => this.lib.addTab(wc, win))
  }

  selectTab(wc: WebContents): void {
    this.report(() => this.lib.selectTab(wc))
  }

  private report(run: () => void): void {
    this.reporting = true
    try {
      run()
    } finally {
      this.reporting = false
    }
  }

  menuItems(wc: WebContents, params: ContextMenuParams): MenuItem[] {
    return this.lib.getContextMenuItems(wc, params)
  }

  // --- toolbar ---

  /** The buttons as they look for one tab. */
  async buttons(wc: WebContents): Promise<ExtensionButton[]> {
    const tabId = wc.id
    return Promise.all(
      this.action.getState().actions.map(async (a) => {
        const here = { ...a, ...a.tabs[tabId] }
        const icon = this.action.handleCRXRequest({
          url: `crx://extension-icon/${a.id}/32/2?tabId=${tabId}`,
        })
        return {
          id: a.id,
          title: here.title || (this.ses.extensions.getExtension(a.id)?.name ?? ''),
          icon: icon.ok
            ? `data:image/png;base64,${Buffer.from(await icon.arrayBuffer()).toString('base64')}`
            : null,
          badge: String(here.text ?? '').slice(0, 5),
          badgeColor: badgeColor(here.color),
        }
      }),
    )
  }

  click(wc: WebContents, extensionId: string, right: number): void {
    if (!this.ses.extensions.getExtension(extensionId)) return
    this.action.activateClick(at(extensionId, wc.id, right))
  }

  contextMenu(wc: WebContents, extensionId: string, right: number): void {
    if (!this.ses.extensions.getExtension(extensionId)) return
    this.action.activateContextMenu(at(extensionId, wc.id, right))
  }

  // --- installed extensions ---

  list(): (ExtensionRow & { version: string | null; error: string | null })[] {
    return this.store.all().map((row) => ({
      ...row,
      version: this.loaded(row.path)?.version ?? null,
      error: this.errors.get(row.path) ?? null,
    }))
  }

  private loaded(path: string): Extension | undefined {
    return this.ses.extensions.getAllExtensions().find((e) => e.path === path)
  }

  /** Start every enabled extension. One that fails is listed with its error and holds up nothing. */
  async loadAll(): Promise<void> {
    await Promise.all(
      this.store
        .all()
        .filter((r) => r.enabled)
        .map((r) => this.load(r.path)),
    )
  }

  private async load(path: string): Promise<Extension | null> {
    this.errors.delete(path)
    try {
      return await this.ses.extensions.loadExtension(path)
    } catch (e) {
      this.errors.set(path, e instanceof Error ? e.message : 'It could not be loaded.')
      return null
    }
  }

  /** Ask for a folder, show what the extension wants, and install it. */
  async addUnpacked(): Promise<void> {
    const picked = await dialog.showOpenDialog({
      title: 'Choose the folder that contains manifest.json',
      properties: ['openDirectory'],
    })
    const path = picked.filePaths[0]
    if (picked.canceled || !path) return
    const manifest = await readFile(join(path, 'manifest.json'), 'utf8').then(
      summarizeManifest,
      () => null,
    )
    if (!manifest) {
      dialog.showErrorBox('Not an extension', 'That folder has no manifest.json boogle can use.')
      return
    }
    const name = manifest.name.startsWith('__MSG_') ? 'this extension' : `“${manifest.name}”`
    if (!(await this.confirm(`Add ${name}?`, manifest.access))) return
    const old = this.loaded(path)
    if (old) this.ses.extensions.removeExtension(old.id)
    const ext = await this.load(path)
    if (ext) this.store.put({ path, name: ext.name, enabled: true })
    else dialog.showErrorBox('The extension was not added', this.errors.get(path) ?? '')
  }

  async setEnabled(path: string, on: boolean): Promise<void> {
    const row = this.store.get(path)
    if (!row) return
    this.store.put({ ...row, enabled: on })
    const ext = this.loaded(path)
    if (on && !ext) await this.load(path)
    if (!on && ext) this.ses.extensions.removeExtension(ext.id)
    if (!on) this.errors.delete(path)
  }

  /** Forget the extension. Its folder is the user's and stays where it is. */
  remove(path: string): void {
    const ext = this.loaded(path)
    if (ext) this.ses.extensions.removeExtension(ext.id)
    this.errors.delete(path)
    this.store.remove(path)
  }

  private async confirm(
    message: string,
    access: string[],
    raw: readonly string[] = [],
  ): Promise<boolean> {
    // Name permissions we have no words for, rather than leaving them out.
    const lines = access.length ? access : raw.length ? [raw.join(', ')] : []
    const { response } = await dialog.showMessageBox({
      type: 'question',
      message,
      detail: lines.length
        ? `It will be able to:\n${lines.map((l) => `• ${l}`).join('\n')}`
        : 'It asks for no special access.',
      buttons: ['Cancel', 'Allow'],
      defaultId: 0,
      cancelId: 0,
    })
    return response === 1
  }
}

const at = (extensionId: string, tabId: number, right: number): ClickDetails => ({
  extensionId,
  tabId,
  anchorRect: { x: right, y: 40, width: 0, height: 32 },
})
