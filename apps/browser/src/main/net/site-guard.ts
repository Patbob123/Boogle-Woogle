import type { OnBeforeRequestListenerDetails, Session, WebContents } from 'electron'
import { type ErrorInfo, errorPageUrl } from '../error-page'
import type { DangerList } from './danger-list'

const ERR_BLOCKED_BY_CLIENT = -20
/** No name, no network: trying without encryption wouldn't help. */
const UNREACHABLE = new Set([-105, -106, -137])
/** Some servers never answer on the secure port, and Chromium would wait for minutes. */
const UPGRADE_TIMEOUT = 8000

/** Hosts on this computer or the local network, which can't get a certificate. */
export function isLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '')
  if (host.startsWith('['))
    // Loopback, unique local (fc00::/7) and link-local (fe80::/10).
    return host === '[::1]' || /^\[(f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):/.test(host)
  if (/^[\d.]+$/.test(host)) {
    const [a = 0, b = 0] = host.split('.').map(Number)
    return (
      a === 127 ||
      a === 10 ||
      a === 0 ||
      (a === 192 && b === 168) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 169 && b === 254)
    )
  }
  return !host.includes('.') || /\.(local|localhost|lan|internal|test|home\.arpa)$/.test(host)
}

/** An unencrypted address on the internet. */
export function isInsecure(url: string): boolean {
  const u = URL.parse(url)
  return u?.protocol === 'http:' && !isLocalHost(u.hostname)
}

interface Upgrade {
  /** Redirects keep the ID of their request; another navigation has another. */
  request: number
  /** The address as it was asked for. */
  url: string
  timer: NodeJS.Timeout
}

export interface GuardOptions {
  danger: DangerList
  httpsOnly: () => boolean
  warnDangerous: () => boolean
  timeout?: number
}

/**
 * Keeps one session's tabs off dangerous and unencrypted sites, unless the user chooses to go on.
 * Those choices last until boogle quits (or the private window closes).
 */
export class SiteGuard {
  private readonly allowed = { http: new Set<string>(), danger: new Set<string>() }
  private readonly upgrades = new Map<number, Upgrade>()

  constructor(private readonly o: GuardOptions) {}

  private isDangerous(url: string): boolean {
    if (!this.o.warnDangerous()) return false
    const host = URL.parse(url)?.hostname
    return !!host && !this.allowed.danger.has(host) && this.o.danger.has(host)
  }

  /** What to do with a request: null to let it through. */
  check(
    d: Pick<OnBeforeRequestListenerDetails, 'id' | 'url' | 'resourceType' | 'webContents'>,
  ): { cancel: true } | { redirectURL: string } | null {
    // Dangerous sites are kept out of other sites' pages as well.
    if (this.isDangerous(d.url)) return { cancel: true }
    const wc = d.webContents
    if (d.resourceType !== 'mainFrame' || !wc) return null
    const earlier = this.upgrades.get(wc.id)
    const same = earlier?.request === d.id
    if (!same) this.settle(wc.id)
    if (!this.o.httpsOnly() || !isInsecure(d.url)) return null
    const url = new URL(d.url)
    if (this.allowed.http.has(url.hostname)) return null
    // A secure site that sends us back to http ends up here again, until Chromium has had enough.
    if (!same) {
      const timer = setTimeout(() => this.giveUp(wc), this.o.timeout ?? UPGRADE_TIMEOUT)
      this.upgrades.set(wc.id, { request: d.id, url: d.url, timer })
    }
    url.protocol = 'https:'
    return { redirectURL: url.toString() }
  }

  attach(ses: Session): void {
    ses.webRequest.onResponseStarted({ urls: ['https://*/*'], types: ['mainFrame'] }, (d) => {
      const id = d.webContentsId
      if (id !== undefined && this.upgrades.get(id)?.request === d.id) this.settle(id)
    })
  }

  /** The upgraded page has arrived, or doesn't matter any more. Returns what had been asked for. */
  private settle(id: number): string | null {
    const upgrade = this.upgrades.get(id)
    if (!upgrade) return null
    clearTimeout(upgrade.timer)
    this.upgrades.delete(id)
    return upgrade.url
  }

  private giveUp(wc: WebContents): void {
    const url = this.settle(wc.id)
    if (!url || wc.isDestroyed()) return
    wc.stop()
    void wc.loadURL(errorPageUrl({ kind: 'http', code: -118, desc: 'ERR_TIMED_OUT', url }))
  }

  /** A page failed to load. If that was our doing, the warning to show instead of an error. */
  failed(wc: WebContents, url: string, code: number): Pick<ErrorInfo, 'kind' | 'url'> | null {
    const asked = this.settle(wc.id)
    if (code === ERR_BLOCKED_BY_CLIENT && this.isDangerous(url)) return { kind: 'danger', url }
    if (!asked) return null
    return { kind: UNREACHABLE.has(code) ? 'net' : 'http', url: asked }
  }

  /** The user followed the link on a warning page that opens the site after all. */
  allow(warning: ErrorInfo): void {
    const host = URL.parse(warning.url)?.hostname
    if (host && (warning.kind === 'http' || warning.kind === 'danger'))
      this.allowed[warning.kind].add(host)
  }
}
