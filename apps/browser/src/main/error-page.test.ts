import { describe, expect, it } from 'vitest'
import {
  errorPageHtml,
  errorPageUrl,
  failedUrlOf,
  isCertError,
  isErrorPage,
  parseErrorUrl,
} from './error-page'

const info = {
  kind: 'net',
  code: -102,
  desc: 'ERR_CONNECTION_REFUSED',
  url: 'https://example.com/a?b=1',
} as const

describe('error pages', () => {
  it('round-trips through a boogle://error URL', () => {
    const url = errorPageUrl(info)
    expect(isErrorPage(url)).toBe(true)
    expect(parseErrorUrl(url)).toEqual(info)
    expect(failedUrlOf(url)).toBe(info.url)
  })
  it('treats -2xx as certificate errors', () => {
    expect(isCertError(-200)).toBe(true)
    expect(isCertError(-202)).toBe(true)
    expect(isCertError(-102)).toBe(false)
    expect(isCertError(-300)).toBe(false)
  })
  it('rejects malformed or unknown error URLs', () => {
    expect(parseErrorUrl('boogle://error/?kind=evil&url=x')).toBeNull()
    expect(parseErrorUrl('https://a.com')).toBeNull()
    expect(failedUrlOf(errorPageUrl({ ...info, url: 'javascript:alert(1)' }))).toBeNull()
  })
  it('escapes everything it prints', () => {
    const html = errorPageHtml({
      kind: 'net',
      code: -1,
      desc: '<script>alert(1)</script>',
      url: 'https://a.com/"><img src=x>',
    })
    expect(html).not.toContain('<script>alert')
    expect(html).not.toContain('"><img')
  })
  it('never offers to bypass a certificate error', () => {
    const html = errorPageHtml({ ...info, kind: 'cert', code: -202 })
    expect(html).toContain('Back to safety')
    expect(html.toLowerCase()).not.toContain('proceed')
    expect(html).not.toContain('https://example.com')
  })
})
