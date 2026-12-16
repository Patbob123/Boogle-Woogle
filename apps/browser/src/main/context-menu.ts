import {
  type BaseWindow,
  type ContextMenuParams,
  clipboard,
  Menu,
  type WebContents,
} from 'electron'
import { buildMenuModel, type MenuEntry } from './context-menu-model'
import { isLoadable } from './url'

export interface MenuDeps {
  win: BaseWindow
  openTab(url: string, activate: boolean): void
  searchUrl(query: string): string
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
      case 'copyLink':
      case 'copyImageUrl':
        clipboard.writeText(arg)
        break
      case 'copyImage':
        wc.copyImageAt(p.x, p.y)
        break
      case 'saveImage':
        if (isLoadable(arg)) wc.downloadURL(arg)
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
      case 'inspect':
        wc.inspectElement(p.x, p.y)
        break
    }
  }

  Menu.buildFromTemplate(
    model.map((e) =>
      'separator' in e
        ? { type: 'separator' as const }
        : { label: e.label, enabled: e.enabled ?? true, click: () => run(e) },
    ),
  ).popup({ window: deps.win })
}
