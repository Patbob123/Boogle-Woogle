import type { WebContents } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isLocalHost } from '../url'
import { DangerList, parseHosts } from './danger-list'
import { isInsecure, SiteGuard } from './site-guard'

const list = async (hosts: string[]) => {
  const danger = new DangerList('/nowhere', async () => new Response(''))
  Object.assign(danger, { hosts: new Set(hosts) })
  return danger
}

describe('list of dangerous sites', () => {
  it('reads hosts and skips everything else', () => {
    const text = '# Title\nEvil.example\r\n1.2.3.4\n<html>\nlocalhost\n\na b.example'
    expect([...parseHosts(text)]).toEqual(['evil.example', '1.2.3.4'])
  })
  it('covers subdomains, but not lookalikes or parents', async () => {
    const danger = await list(['evil.example', 'bad.host.example'])
    for (const h of ['evil.example', 'www.evil.example', 'EVIL.example', 'evil.example.'])
      expect(danger.has(h)).toBe(true)
    for (const h of ['notevil.example', 'host.example', 'example'])
      expect(danger.has(h)).toBe(false)
  })
  it('keeps the old list when it is sent something else', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    for (const res of [
      new Response('<html>sign in to the wifi</html>'),
      new Response('', { status: 500 }),
    ]) {
      const danger = new DangerList('/nowhere/at/all', async () => res)
      Object.assign(danger, { hosts: new Set(['evil.example']) })
      await danger.refresh()
      expect(danger.has('evil.example')).toBe(true)
    }
    expect(warn).toHaveBeenCalledTimes(2)
    warn.mockRestore()
  })
})

describe('local hosts', () => {
  it('knows them from sites on the internet', () => {
    for (const h of [
      'localhost',
      'nas',
      'printer.local',
      'router.lan',
      '127.0.0.1',
      '10.1.2.3',
      '192.168.1.1',
      '172.16.0.1',
      '172.31.0.1',
      '169.254.1.1',
      '[::1]',
      '[fd00::1]',
      '[fe80::1]',
    ])
      expect(isLocalHost(h), h).toBe(true)
    for (const h of [
      'example.com',
      'local.example.com',
      '8.8.8.8',
      '172.32.0.1',
      '192.169.0.1',
      '[2606:4700::1111]',
    ])
      expect(isLocalHost(h), h).toBe(false)
    expect(isInsecure('http://example.com/')).toBe(true)
    expect(isInsecure('https://example.com/')).toBe(false)
    expect(isInsecure('http://192.168.1.1/')).toBe(false)
  })
})

describe('site guard', () => {
  const wc = { id: 7, isDestroyed: () => false, stop: vi.fn(), loadURL: vi.fn() }
  const page = wc as unknown as WebContents
  const settings = { https: true, danger: true }
  const make = async () =>
    new SiteGuard({
      danger: await list(['evil.example']),
      httpsOnly: () => settings.https,
      warnDangerous: () => settings.danger,
    })
  const open = (g: SiteGuard, url: string, id = 1) =>
    g.check({ id, url, resourceType: 'mainFrame', webContents: page })

  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    Object.assign(settings, { https: true, danger: true })
  })
  afterEach(() => void vi.useRealTimers())

  it('upgrades pages on the internet, and only those', async () => {
    const g = await make()
    expect(open(g, 'http://a.com/x?y=1')).toEqual({ redirectURL: 'https://a.com/x?y=1' })
    expect(open(g, 'https://a.com/')).toBeNull()
    expect(open(g, 'http://localhost:3000/')).toBeNull()
    expect(
      g.check({ id: 1, url: 'http://a.com/i.png', resourceType: 'image', webContents: page }),
    ).toBeNull()
    settings.https = false
    expect(open(g, 'http://a.com/')).toBeNull()
  })

  it('offers the original address when the secure one fails, and remembers a yes', async () => {
    const g = await make()
    open(g, 'http://a.com/x')
    // The same request comes by again after the redirect.
    open(g, 'https://a.com/x')
    expect(g.failed(page, 'https://a.com/x', -107)).toEqual({ kind: 'http', url: 'http://a.com/x' })
    g.allow({ kind: 'http', code: 0, desc: '', url: 'http://a.com/x' })
    expect(open(g, 'http://a.com/x', 2)).toBeNull()
    expect(open(g, 'http://b.com/', 3)).not.toBeNull()
  })

  it('does not blame encryption for a missing network or for another page', async () => {
    const g = await make()
    open(g, 'http://a.com/')
    expect(g.failed(page, 'https://a.com/', -105)).toEqual({ kind: 'net', url: 'http://a.com/' })
    open(g, 'http://a.com/', 2)
    open(g, 'https://b.com/', 3)
    expect(g.failed(page, 'https://b.com/', -102)).toBeNull()
  })

  it('stops waiting for a server that does not answer', async () => {
    const g = await make()
    open(g, 'http://a.com/')
    vi.advanceTimersByTime(8000)
    expect(wc.stop).toHaveBeenCalled()
    expect(wc.loadURL.mock.calls[0]?.[0]).toContain('kind=http')
    vi.clearAllMocks()
    open(g, 'http://a.com/', 2)
    open(g, 'https://b.com/', 3)
    vi.advanceTimersByTime(8000)
    expect(wc.loadURL).not.toHaveBeenCalled()
  })

  it('blocks dangerous sites everywhere until told otherwise', async () => {
    const g = await make()
    const url = 'https://login.evil.example/'
    expect(open(g, url)).toEqual({ cancel: true })
    expect(g.check({ id: 2, url, resourceType: 'script', webContents: page })).toEqual({
      cancel: true,
    })
    expect(g.failed(page, url, -20)).toEqual({ kind: 'danger', url })
    // A certificate error has no way around it.
    g.allow({ kind: 'cert', code: 0, desc: '', url })
    expect(open(g, url)).toEqual({ cancel: true })
    g.allow({ kind: 'danger', code: 0, desc: '', url })
    expect(open(g, url)).toBeNull()
    expect(open(g, 'https://evil.example/')).toEqual({ cancel: true })
    settings.danger = false
    expect(open(g, 'https://evil.example/')).toBeNull()
  })
})
