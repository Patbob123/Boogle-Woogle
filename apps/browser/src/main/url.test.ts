import { describe, expect, it } from 'vitest'
import {
  isLoadable,
  isNewTab,
  isSavableImage,
  isTabUrl,
  refererFor,
  resolveDrop,
  resolveInput,
} from './url'

describe('resolveInput', () => {
  it('passes http(s) urls through', () => {
    expect(resolveInput('https://example.com/a?b=1')).toBe('https://example.com/a?b=1')
    expect(resolveInput('http://example.com')).toBe('http://example.com/')
  })
  it('adds https:// to bare hosts', () => {
    expect(resolveInput('example.com')).toBe('https://example.com/')
    expect(resolveInput('sub.example.co.uk/path')).toBe('https://sub.example.co.uk/path')
  })
  it('opens things on the local network, which have no certificate, with http://', () => {
    for (const [typed, url] of [
      ['localhost:3000', 'http://localhost:3000/'],
      ['localhost/x?y', 'http://localhost/x?y'],
      ['192.168.1.1', 'http://192.168.1.1/'],
      ['10.0.0.2:8080/admin', 'http://10.0.0.2:8080/admin'],
      ['[::1]:5173', 'http://[::1]:5173/'],
      ['router:8080', 'http://router:8080/'],
      ['nas.local', 'http://nas.local/'],
      ['1.1.1.1', 'https://1.1.1.1/'],
    ] as const)
      expect(resolveInput(typed), typed).toBe(url)
  })
  it('searches for what only resembles an address', () => {
    for (const typed of ['me@example.com', '3:2', '999.1.1.1', '1.2.3', 'cats: a.com', 'node 18.2'])
      expect(resolveInput(typed), typed).toContain('duckduckgo.com/?q=')
  })
  it('searches for everything else', () => {
    expect(resolveInput('cats in hats')).toBe('https://duckduckgo.com/?q=cats%20in%20hats')
    expect(resolveInput('what is 1.5 times 2')).toContain('duckduckgo.com/?q=')
  })
  it('refuses dangerous schemes', () => {
    expect(resolveInput('javascript:alert(1)')).toBeNull()
    expect(resolveInput('file:///etc/passwd')).toBeNull()
    expect(resolveInput('data:text/html,<script>1</script>')).toBeNull()
    expect(resolveInput('ftp://example.com')).toBeNull()
  })
  it('ignores blank input', () => {
    expect(resolveInput('   ')).toBeNull()
  })
})

describe('isLoadable', () => {
  it('allows only http and https', () => {
    expect(isLoadable('https://a.com')).toBe(true)
    expect(isLoadable('file:///x')).toBe(false)
    expect(isLoadable('not a url')).toBe(false)
  })
})

describe('isNewTab / isTabUrl', () => {
  it('accepts the new tab page with or without a trailing slash', () => {
    expect(isNewTab('boogle://newtab')).toBe(true)
    expect(isNewTab('boogle://newtab/')).toBe(true)
    expect(isNewTab('boogle://settings')).toBe(false)
  })
  it('lets tabs load only web pages and the new tab page', () => {
    expect(isTabUrl('boogle://newtab')).toBe(true)
    expect(isTabUrl('boogle://other')).toBe(false)
    expect(isTabUrl('https://a.com')).toBe(true)
  })
})

describe('saving images', () => {
  it('takes web, data and blob images only', () => {
    for (const url of ['https://a.test/x', 'data:image/png;base64,AA', 'blob:https://a.test/1'])
      expect(isSavableImage(url)).toBe(true)
    for (const url of [
      'file:///etc/passwd',
      'data:text/html,x',
      'javascript:1',
      'boogle://settings',
    ])
      expect(isSavableImage(url)).toBe(false)
  })
  it('tells other sites only the origin, and nothing without encryption', () => {
    expect(refererFor('https://a.test/p?q=1#h', 'https://a.test/i.png')).toBe(
      'https://a.test/p?q=1',
    )
    expect(refererFor('https://a.test/p?q=1', 'https://b.test/i.png')).toBe('https://a.test/')
    expect(refererFor('https://a.test/p', 'http://b.test/i.png')).toBeNull()
    expect(refererFor('https://a.test/p', 'data:image/png,x')).toBeNull()
  })
})

describe('resolveDrop', () => {
  const query = (text: string) => new URL(resolveDrop(text)).searchParams.get('q')
  it('searches for text, on one line and not endlessly long', () => {
    expect(query('  frosted\n  glass ')).toBe('frosted glass')
    expect(query('word '.repeat(2000))).toHaveLength(1000)
  })
  it('opens links and addresses', () => {
    expect(resolveDrop('https://example.com/a')).toBe('https://example.com/a')
    expect(resolveDrop('example.com')).toBe('https://example.com/')
  })
  it('never opens what a page may not lead to', () => {
    for (const text of ['boogle://settings', 'javascript:alert(1)', 'file:///etc/passwd'])
      expect(query(text), text).toBe(text)
  })
})
