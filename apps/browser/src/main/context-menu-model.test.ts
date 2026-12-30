import { describe, expect, it } from 'vitest'
import { buildMenuModel, type MenuParams } from './context-menu-model'

const base: MenuParams = {
  linkURL: '',
  srcURL: '',
  mediaType: 'none',
  selectionText: '',
  isEditable: false,
  editFlags: { canCut: false, canCopy: false, canPaste: false, canSelectAll: false },
  misspelledWord: '',
  dictionarySuggestions: [],
}
const nav = { canGoBack: true, canGoForward: false }
const ids = (p: Partial<MenuParams>) =>
  buildMenuModel({ ...base, ...p }, nav).map((e) => ('separator' in e ? '-' : e.id))

describe('buildMenuModel', () => {
  it('shows page items on empty space', () => {
    expect(ids({})).toEqual([
      'back',
      'forward',
      'reload',
      '-',
      'print',
      'savePdf',
      '-',
      'screenshot',
      'inspect',
    ])
  })
  it('reflects history state', () => {
    const m = buildMenuModel(base, nav)
    expect(m[0]).toMatchObject({ id: 'back', enabled: true })
    expect(m[1]).toMatchObject({ id: 'forward', enabled: false })
  })
  it('shows link items instead of page items', () => {
    expect(ids({ linkURL: 'https://a.com' })).toEqual([
      'openLink',
      'openLinkBackground',
      'openLinkSplit',
      'copyLink',
      '-',
      'screenshot',
      'inspect',
    ])
  })
  it('shows image items', () => {
    expect(ids({ mediaType: 'image', srcURL: 'https://a.com/x.png' })).toContain('saveImage')
  })
  it('offers copy and search for a selection, truncating long text', () => {
    const m = buildMenuModel({ ...base, selectionText: 'x'.repeat(50) }, nav)
    const search = m.find((e) => 'id' in e && e.id === 'search')
    expect(search && 'label' in search && search.label.length).toBeLessThan(45)
  })
  it('shows edit items and spelling suggestions in editable fields', () => {
    const got = ids({
      isEditable: true,
      misspelledWord: 'teh',
      dictionarySuggestions: ['the', 'tea'],
    })
    expect(got).toEqual([
      'spell',
      'spell',
      'addWord',
      '-',
      'cut',
      'copy',
      'paste',
      'selectAll',
      '-',
      'screenshot',
      'inspect',
    ])
  })
})
