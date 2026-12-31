import {
  type BaseWindow,
  type ContextMenuParams,
  clipboard,
  Menu,
  MenuItem,
  type WebContents,
} from 'electron'
import { buildMenuModel, type MenuEntry } from './context-menu-model'
import { togglePip } from './pip'
import { print, savePdf } from './print'
import { isLoadable, isSavableImage } from './url'

export interface MenuDeps {
  win: BaseWindow
  openTab(url: string, activate: boolean): void
  openSplit(url: string): void
  screenshot(at: { x: number; y: number }): void
  searchUrl(query: string): string
  saveImage(url: string): void
  /** Items that extensions add. */
  extra: MenuItem[]
}

/** Native context menu for a page: link, image, selection, editable and page variants. */
export function showContextMenu(wc: WebContents, p: ContextMenuParams, deps: MenuDeps): void {
  const nav = wc.navigationHistory
  const model = buildMenuModel(p, { canGoBack: nav.canGoBack(), canGoForward: nav.canGoForward() })

  const run = (e: Exclude<MenuEntry, { separator: true }>): void => {
    const arg = e.arg ?? ''
    switch (e.id) {
      case 'openLink':
      case 'openImage':
        if (isLoadable(arg)) deps.openTab(arg, true)
        break
      case 'openLinkBackground':
        if (isLoadable(arg)) deps.openTab(arg, false)
        break
      case 'openLinkSplit':
        if (isLoadable(arg)) deps.openSplit(arg)
        break
      case 'copyLink':
      case 'copyImageUrl':
        clipboard.writeText(arg)
        break
      case 'copyImage':
        wc.copyImageAt(p.x, p.y)
        break
      case 'saveImage':
        if (isSavableImage(arg)) deps.saveImage(arg)
        break
      case 'cut':
        wc.cut()
        break
      case 'copy':
        wc.copy()
        break
      case 'paste':
        wc.paste()
        break
      case 'selectAll':
        wc.selectAll()
        break
      case 'search':
        deps.openTab(deps.searchUrl(arg), true)
        break
      case 'spell':
        wc.replaceMisspelling(arg)
        break
      case 'addWord':
        wc.session.addWordToSpellCheckerDictionary(arg)
        break
      case 'back':
        if (nav.canGoBack()) nav.goBack()
        break
      case 'forward':
        if (nav.canGoForward()) nav.goForward()
        break
      case 'reload':
        wc.reload()
        break
      case 'pip':
        if (p.frame) void togglePip(p.frame, p)
        break
      case 'print':
        void print(wc, deps.win)
        break
      case 'savePdf':
        void savePdf(wc, deps.win)
        break
      case 'screenshot':
        deps.screenshot({ x: p.x, y: p.y })
        break
      case 'inspect':
        wc.inspectElement(p.x, p.y)
        break
    }
  }

  const menu = Menu.buildFromTemplate(
    model.map((e) =>
      'separator' in e
        ? { type: 'separator' as const }
        : // A single & would mark a letter for the keyboard, and not show.
          { label: e.label.replaceAll('&', '&&'), enabled: e.enabled ?? true, click: () => run(e) },
    ),
  )
  if (deps.extra.length) {
    menu.append(new MenuItem({ type: 'separator' }))
    for (const item of deps.extra) menu.append(item)
  }
  menu.popup({ window: deps.win })
}
