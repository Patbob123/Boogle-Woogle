import { randomUUID } from 'node:crypto'
import { readdir, readFile, rm } from 'node:fs/promises'
import { join, sep } from 'node:path'
import type { ExtensionButton, StoreOffer } from '@boogle/protocol'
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
import {
  badgeColor,
  describeAccess,
  type ManifestSummary,
  summarizeManifest,
  translatedName,
} from './describe'
import type { ExtensionRow, ExtensionStore } from './store'
import { download, isNewer, latestVersion, storeIdOf, unpack } from './web-store'

/** What extensions may ask of the browser; implemented on top of the windows. */
export interface BrowserHooks {
  createTab(url: string | undefined, active: boolean, windowId?: number): [WebContents, BaseWindow]
  selectTab(wc: WebContents): void
  closeTab(wc: WebContents): void
  createWindow(url: string | undefined): BaseWindow
  showPopup(win: BaseWindow, extensionId: string, url: string, right: number): void
  /** Toolbar buttons changed: badge, icon, title, or which tab they are about. */
  buttonsChanged(): void
  /** An install moved along, or an extension came or went. */
  storeChanged(): void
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
    private readonly hooks: BrowserHooks,
    /** Where extensions from the Web Store are unpacked. Everything in it is ours to delete. */
    private readonly dir: string,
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

  list(): (ExtensionRow & {
    version: string | null
    error: string | null
    update: string | null
  })[] {
    return this.store.all().map((row) => ({
      ...row,
      version: this.loaded(row.path)?.version ?? null,
      error: this.errors.get(row.path) ?? null,
      update: this.approvals.get(row.path)?.version ?? null,
    }))
  }

  private loaded(path: string): Extension | undefined {
    return this.ses.extensions.getAllExtensions().find((e) => e.path === path)
  }

  /** Start every enabled extension. One that fails is listed with its error and holds up nothing. */
  async loadAll(): Promise<void> {
    const rows = await Promise.all(this.store.all().map((r) => this.placeUpdate(r)))
    await this.cleanUp()
    await Promise.all(rows.filter((r) => r.enabled).map((r) => this.load(r.path)))
  }

  private async load(path: string): Promise<Extension | null> {
    this.errors.delete(path)
    try {
      return await this.ses.extensions.loadExtension(path)
    } catch (e) {
      this.errors.set(path, messageOf(e))
      return null
    }
  }

  private unload(path: string): void {
    const ext = this.loaded(path)
    if (ext) this.ses.extensions.removeExtension(ext.id)
    this.errors.delete(path)
  }

  /** Ask for a folder, show what the extension wants, and install it. */
  async addUnpacked(): Promise<void> {
    const picked = await dialog.showOpenDialog({
      title: 'Choose the folder that contains manifest.json',
      properties: ['openDirectory'],
    })
    const path = picked.filePaths[0]
    if (picked.canceled || !path) return
    const manifest = await readManifest(path)
    if (!manifest) {
      dialog.showErrorBox('Not an extension', 'That folder has no manifest.json boogle can use.')
      return
    }
    if (!(await this.confirm(`Add “${manifest.name}”?`, manifest.access))) return
    this.unload(path)
    const ext = await this.load(path)
    if (ext) this.store.put({ path, name: ext.name, enabled: true, storeId: null, nextPath: null })
    else dialog.showErrorBox('The extension was not added', this.errors.get(path) ?? '')
  }

  async setEnabled(path: string, on: boolean): Promise<void> {
    const row = this.store.get(path)
    if (!row) return
    this.store.put({ ...row, enabled: on })
    if (!on) this.unload(path)
    else if (!this.loaded(path)) await this.load(path)
  }

  /** Forget the extension. A folder the user picked stays where it is; our own copy goes. */
  remove(path: string): void {
    const row = this.store.get(path)
    if (!row) return
    this.unload(path)
    this.approvals.delete(path)
    this.store.remove(path)
    if (row.storeId) for (const p of [row.path, row.nextPath]) if (p) void this.discard(p)
    this.hooks.storeChanged()
  }

  // --- Chrome Web Store ---

  /** Downloads under way, with how much has arrived (0 to 1). */
  private readonly installing = new Map<string, number>()
  /** Downloaded updates that want more access than the user agreed to, by the row's path. */
  private readonly approvals = new Map<string, ManifestSummary>()

  /** What the toolbar should offer on this page; null when it isn't a Web Store extension. */
  storeOffer(url: string): StoreOffer | null {
    const id = storeIdOf(url)
    if (!id) return null
    const progress = this.installing.get(id)
    if (progress !== undefined) return { state: 'adding', progress }
    const installed = this.store.fromStore(id) || this.ses.extensions.getExtension(id)
    return { state: installed ? 'added' : 'add', progress: 0 }
  }

  async addFromStore(url: string): Promise<void> {
    const id = storeIdOf(url)
    if (!id || this.storeOffer(url)?.state !== 'add') return
    this.installing.set(id, 0)
    this.hooks.storeChanged()
    let path: string | null = null
    try {
      path = await this.fetchFromStore(id, (part) => {
        this.installing.set(id, part)
        this.hooks.storeChanged()
      })
      const manifest = await readManifest(path)
      if (!manifest) throw new Error('boogle can’t use this kind of extension.')
      if (await this.confirm(`Add “${manifest.name}”?`, manifest.access)) {
        const ext = await this.load(path)
        if (!ext) throw new Error(this.errors.get(path))
        this.store.put({ path, name: ext.name, enabled: true, storeId: id, nextPath: null })
        path = null
      }
    } catch (e) {
      dialog.showErrorBox('The extension was not added', messageOf(e))
    } finally {
      if (path) {
        this.errors.delete(path)
        await this.discard(path)
      }
      this.installing.delete(id)
      this.hooks.storeChanged()
    }
  }

  /** Download, check and unpack into a new folder of our own. */
  private async fetchFromStore(id: string, onProgress?: (part: number) => void): Promise<string> {
    const crx = await download(id, onProgress)
    const path = join(this.dir, id, randomUUID())
    try {
      await unpack(crx, id, path)
      return path
    } catch (e) {
      await this.discard(path)
      throw e
    }
  }

  /** Download newer versions of Web Store extensions. They are put in place at the next start. */
  async checkForUpdates(): Promise<void> {
    for (const { path, storeId } of this.store.all().filter((r) => r.enabled && r.storeId)) {
      const id = storeId as string
      try {
        const row = this.store.get(path)
        const have = await readManifest(row?.nextPath ?? path)
        if (!row || !have) continue
        const latest = await latestVersion(id)
        if (!latest || !isNewer(latest, have.version)) continue
        const nextPath = await this.fetchFromStore(id)
        // It may have been removed or changed while we were downloading.
        const now = this.store.get(path)
        if (!now) await this.discard(nextPath)
        else {
          this.store.put({ ...now, nextPath })
          if (now.nextPath) await this.discard(now.nextPath)
          await this.reviewUpdate({ ...now, nextPath })
        }
      } catch (e) {
        console.warn(`Extension ${id} was not updated:`, messageOf(e))
      }
    }
  }

  /** Does the waiting update need the user's approval? Remembers it if so. */
  private async reviewUpdate(row: ExtensionRow): Promise<'ready' | 'ask' | 'broken'> {
    const next = row.nextPath && (await readManifest(row.nextPath))
    if (!next) return 'broken'
    const have = await readManifest(row.path)
    const more = next.access.filter((a) => !have?.access.includes(a))
    if (!more.length) return 'ready'
    this.approvals.set(row.path, next)
    return 'ask'
  }

  private async placeUpdate(row: ExtensionRow): Promise<ExtensionRow> {
    if (!row.nextPath) return row
    const review = await this.reviewUpdate(row)
    if (review === 'ready') return this.store.promote(row)
    if (review === 'broken') this.store.put({ ...row, nextPath: null })
    return row
  }

  /** The user looked at an update that wants more access: ask, then switch to it now. */
  async approveUpdate(path: string): Promise<void> {
    const row = this.store.get(path)
    const next = this.approvals.get(path)
    if (!row?.nextPath || !next) return
    if (!(await this.confirm(`Update “${next.name}” to ${next.version}?`, next.access))) return
    this.approvals.delete(path)
    this.unload(path)
    const placed = this.store.promote(row)
    if (placed.enabled) await this.load(placed.path)
    await this.discard(path)
  }

  /** Delete one of our own unpacked copies; never anything outside our folder. */
  private async discard(path: string): Promise<void> {
    if (!path.startsWith(this.dir + sep)) return
    await rm(path, { recursive: true, force: true }).catch(() => {})
  }

  /** Delete copies nothing refers to any more: replaced versions and interrupted downloads. */
  private async cleanUp(): Promise<void> {
    const used = new Set(this.store.all().flatMap((r) => [r.path, r.nextPath]))
    const ids = await readdir(this.dir).catch(() => [])
    for (const id of ids.filter((x) => /^[a-p]{32}$/.test(x))) {
      for (const copy of await readdir(join(this.dir, id)).catch(() => [])) {
        const path = join(this.dir, id, copy)
        if (!used.has(path)) void this.discard(path)
      }
    }
  }

  private async confirm(message: string, access: string[]): Promise<boolean> {
    const { response } = await dialog.showMessageBox({
      type: 'question',
      message,
      detail: access.length
        ? `It will be able to:\n${access.map((l) => `• ${l}`).join('\n')}`
        : 'It asks for no special access.',
      buttons: ['Cancel', 'Allow'],
      defaultId: 0,
      cancelId: 0,
    })
    return response === 1
  }
}

const messageOf = (e: unknown): string =>
  e instanceof Error && e.message ? e.message : 'It could not be loaded.'

/** What the extension in this folder says about itself, with its name in the default language. */
async function readManifest(folder: string): Promise<ManifestSummary | null> {
  try {
    const json = (await readFile(join(folder, 'manifest.json'), 'utf8')).replace(/^\uFEFF/, '')
    const summary = summarizeManifest(json)
    const name = summary && translatedName(json)
    if (!name) return summary
    const messages = JSON.parse(await readFile(join(folder, name.file), 'utf8')) as Record<
      string,
      { message?: unknown }
    >
    const hit = Object.entries(messages).find(([k]) => k.toLowerCase() === name.key)?.[1].message
    return typeof hit === 'string' ? { ...summary, name: hit } : summary
  } catch {
    return null
  }
}

const at = (extensionId: string, tabId: number, right: number): ClickDetails => ({
  extensionId,
  tabId,
  anchorRect: { x: right, y: 40, width: 0, height: 32 },
})
