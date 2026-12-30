/** What the page context menu should contain, decided without touching Electron so it can be tested. */
export interface MenuParams {
  linkURL: string
  srcURL: string
  mediaType: string
  selectionText: string
  isEditable: boolean
  editFlags: { canCut: boolean; canCopy: boolean; canPaste: boolean; canSelectAll: boolean }
  misspelledWord: string
  dictionarySuggestions: string[]
}

export interface MenuNav {
  canGoBack: boolean
  canGoForward: boolean
}

export type MenuEntry =
  { separator: true } | { id: string; label: string; enabled?: boolean; arg?: string }

const sep: MenuEntry = { separator: true }

export function buildMenuModel(p: MenuParams, nav: MenuNav): MenuEntry[] {
  const groups: MenuEntry[][] = []

  if (p.isEditable && p.misspelledWord) {
    const g: MenuEntry[] = p.dictionarySuggestions
      .slice(0, 5)
      .map((s) => ({ id: 'spell', label: s, arg: s }))
    if (!g.length) g.push({ id: 'none', label: 'No suggestions', enabled: false })
    g.push({ id: 'addWord', label: 'Add to dictionary', arg: p.misspelledWord })
    groups.push(g)
  }

  if (p.linkURL) {
    groups.push([
      { id: 'openLink', label: 'Open link in new tab', arg: p.linkURL },
      { id: 'openLinkBackground', label: 'Open link in background tab', arg: p.linkURL },
      { id: 'openLinkSplit', label: 'Open link in split view', arg: p.linkURL },
      { id: 'copyLink', label: 'Copy link address', arg: p.linkURL },
    ])
  }

  if (p.mediaType === 'image' && p.srcURL) {
    groups.push([
      { id: 'openImage', label: 'Open image in new tab', arg: p.srcURL },
      { id: 'copyImage', label: 'Copy image' },
      { id: 'copyImageUrl', label: 'Copy image address', arg: p.srcURL },
      { id: 'saveImage', label: 'Save image as…', arg: p.srcURL },
    ])
  }

  if (p.mediaType === 'video') {
    groups.push([{ id: 'pip', label: 'Picture in picture' }])
  }

  if (p.isEditable) {
    groups.push([
      { id: 'cut', label: 'Cut', enabled: p.editFlags.canCut },
      { id: 'copy', label: 'Copy', enabled: p.editFlags.canCopy },
      { id: 'paste', label: 'Paste', enabled: p.editFlags.canPaste },
      { id: 'selectAll', label: 'Select all', enabled: p.editFlags.canSelectAll },
    ])
  } else if (p.selectionText.trim()) {
    const text = p.selectionText.trim()
    const short = text.length > 30 ? `${text.slice(0, 30)}…` : text
    groups.push([
      { id: 'copy', label: 'Copy' },
      { id: 'search', label: `Search for “${short}”`, arg: text },
    ])
  } else if (!p.linkURL && !(p.mediaType === 'image' && p.srcURL)) {
    groups.push([
      { id: 'back', label: 'Back', enabled: nav.canGoBack },
      { id: 'forward', label: 'Forward', enabled: nav.canGoForward },
      { id: 'reload', label: 'Reload' },
    ])
    groups.push([
      { id: 'print', label: 'Print…' },
      { id: 'savePdf', label: 'Save page as PDF…' },
    ])
  }

  groups.push([
    { id: 'screenshot', label: 'Take a picture of this' },
    { id: 'inspect', label: 'Inspect' },
  ])

  const out: MenuEntry[] = []
  for (const g of groups) {
    if (out.length) out.push(sep)
    out.push(...g)
  }
  return out
}
