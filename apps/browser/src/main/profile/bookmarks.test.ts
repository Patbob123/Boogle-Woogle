import { describe, expect, it } from 'vitest'
import { BookmarkStore, parseBookmarksHtml } from './bookmarks'
import { openDb } from './db'

const FILE = `<!DOCTYPE NETSCAPE-Bookmark-file-1>
<H1>Bookmarks</H1>
<DL><p>
  <DT><H3 ADD_DATE="1">Linux</H3>
  <DL><p>
    <DT><A HREF="https://archlinux.org/" ADD_DATE="2">Arch &amp; friends</A>
    <DT><A HREF="javascript:alert(1)">bookmarklet</A>
  </DL><p>
  <DT><A HREF="https://example.com/?a=1&amp;b=2">Example</A>
</DL>`

describe('bookmarks', () => {
  it('parses Netscape files, keeping folders and dropping non-web links', () => {
    expect(parseBookmarksHtml(FILE)).toEqual([
      {
        title: 'Linux',
        children: [{ title: 'Arch & friends', url: 'https://archlinux.org/' }],
      },
      { title: 'Example', url: 'https://example.com/?a=1&b=2' },
    ])
  })

  it('imports into a folder', () => {
    const b = new BookmarkStore(openDb(':memory:'))
    expect(b.import(parseBookmarksHtml(FILE))).toBe(2)
    const [folder] = b.children(null)
    expect(folder?.title).toBe('Imported')
    expect(b.children(folder?.id ?? -1).map((x) => x.title)).toEqual(['Linux', 'Example'])
  })

  it('toggles by URL', () => {
    const b = new BookmarkStore(openDb(':memory:'))
    b.toggle('https://a.test/', 'A')
    expect(b.has('https://a.test/')).toBe(true)
    b.toggle('https://a.test/', 'A')
    expect(b.has('https://a.test/')).toBe(false)
  })

  it('removing a folder removes what is in it', () => {
    const b = new BookmarkStore(openDb(':memory:'))
    const f = b.add('F', null)
    b.add('A', 'https://a.test/', f)
    b.remove(f)
    expect(b.all()).toEqual([])
  })

  it('refuses to move a folder into itself or into a bookmark', () => {
    const b = new BookmarkStore(openDb(':memory:'))
    const outer = b.add('outer', null)
    const inner = b.add('inner', null, outer)
    const link = b.add('A', 'https://a.test/')
    b.update(outer, { title: 'outer', parent: inner })
    b.update(outer, { title: 'outer', parent: link })
    expect(b.get(outer)?.parent).toBeNull()
  })
})
