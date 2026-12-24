import { describe, expect, it } from 'vitest'
import { isInternalPage, isTabUrl, readerSource } from '../url'
import { readerCsp, readerHtml } from './page'
import { type Article, ArticleStore } from './reader'

const article: Article = {
  title: 'A <b>title',
  byline: '',
  site: 'a.test',
  lang: 'en',
  dir: '',
  words: 700,
  content: '<p>Hello</p>',
}

describe('reader mode', () => {
  it('keeps articles under an address that tells where they came from', () => {
    const store = new ArticleStore()
    const url = store.add(article, 'https://a.test/x?y=1&z=2')
    expect(store.get(url)).toEqual(article)
    expect(readerSource(url)).toBe('https://a.test/x?y=1&z=2')
    for (let i = 0; i < 30; i++) store.add(article, 'https://b.test/')
    expect(store.get(url)).toBeNull()
  })

  it('is not a page that websites, or other internal pages, may open', () => {
    const url = 'boogle://reader/x?url=https%3A%2F%2Fa.test%2F'
    expect(isInternalPage(url)).toBe(false)
    expect(isTabUrl(url)).toBe(false)
    expect(readerSource('boogle://reader/x?url=boogle%3A%2F%2Fsettings')).toBeNull()
    expect(readerSource('https://a.test/?url=https://b.test')).toBeNull()
  })

  it('escapes the details and allows no scripts', () => {
    const html = readerHtml(article)
    expect(html).toContain('A &lt;b&gt;title')
    expect(html).toContain('3 min read')
    const csp = readerCsp(':root{}')
    expect(csp).toContain("default-src 'none'")
    expect(csp).not.toContain('script-src')
  })
})
