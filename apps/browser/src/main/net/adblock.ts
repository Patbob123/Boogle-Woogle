import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { FiltersEngine, Request, type RequestType } from '@ghostery/adblocker'
import type { Session, WebContents } from 'electron'
import type { Db } from '../profile/db'
import { readerSource } from '../url'
import { originOf } from './permissions'
import type { SiteGuard } from './site-guard'

const MAX_AGE = 24 * 3_600_000
const MAX_TOKENS = 5000

/** Sites where the user switched blocking off, by host. */
export class AdblockStore {
  // Asked for on every request, so the answers live in memory.
  private readonly off: Set<string>

  constructor(private readonly db: Db) {
    const rows = db.prepare('SELECT host FROM adblock_off').all() as { host: string }[]
    this.off = new Set(rows.map((r) => r.host))
  }

  isOn(url: string): boolean {
    return !this.off.has(siteOf(url) ?? '')
  }

  set(url: string, on: boolean): void {
    const host = siteOf(url)
    if (!host) return
    if (on) {
      this.off.delete(host)
      this.db.prepare('DELETE FROM adblock_off WHERE host = ?').run(host)
    } else {
      this.off.add(host)
      this.db.prepare('INSERT OR IGNORE INTO adblock_off (host) VALUES (?)').run(host)
    }
  }
}

function siteOf(url: string): string | null {
  return originOf(url) ? new URL(url).hostname.replace(/^www\./, '') : null
}

export interface Verdict {
  block: boolean
  /** A harmless stand-in to serve instead, so pages that need the script don't break. */
  redirect?: string
}

export interface PageRules {
  css: string
  scripts: string[]
}

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.slice(0, MAX_TOKENS).filter((x) => typeof x === 'string') : []

/** The filter lists: what to block on the network and what to hide in pages. */
export class Adblock {
  private engine: FiltersEngine | null = null

  /** `build` downloads the lists and returns a serialized engine. */
  constructor(
    private readonly file: string,
    private readonly build: () => Promise<Uint8Array>,
    /** What an older boogle saved. Used until there is a new one, which happens right away. */
    private readonly old?: string,
  ) {}

  /** Load the engine saved by an earlier run. Fast enough (about 12 ms) to wait for at startup. */
  async load(): Promise<void> {
    for (const file of [this.file, this.old]) {
      if (!file) continue
      try {
        this.engine = FiltersEngine.deserialize(new Uint8Array(await readFile(file)))
        return
      } catch {
        // Not there yet, or written by another version of the library: refresh() replaces it.
      }
    }
  }

  get ready(): boolean {
    return this.engine !== null
  }

  /** Get new lists if there are none or they are over a day old. Failing keeps the old ones. */
  async refresh(): Promise<void> {
    const age = await stat(this.file).then(
      (s) => Date.now() - s.mtimeMs,
      () => Number.POSITIVE_INFINITY,
    )
    if (this.engine && age < MAX_AGE) return
    try {
      const bytes = await this.build()
      this.engine = FiltersEngine.deserialize(bytes)
      await mkdir(dirname(this.file), { recursive: true })
      // Write beside it and rename, so a crash never leaves half a file.
      await writeFile(`${this.file}.new`, bytes)
      await rename(`${this.file}.new`, this.file)
      if (this.old) await rm(this.old, { force: true })
    } catch (e) {
      console.warn('Filter lists were not updated:', e instanceof Error ? e.message : e)
    }
  }

  check(url: string, type: RequestType, sourceUrl: string): Verdict {
    if (!this.engine) return { block: false }
    const r = this.engine.match(Request.fromRawDetails({ url, type, sourceUrl }))
    return { block: r.match, redirect: r.redirect?.dataUrl }
  }

  /** Rules for a page that has just started: its site's own, plus the scripts that defuse its ads. */
  forPage(url: string): PageRules {
    return this.cosmetics(url, { getBaseRules: true, getInjectionRules: true })
  }

  /** Rules that depend on which classes, ids and links are in the page. The arguments come from the page. */
  forContent(url: string, found: unknown): PageRules {
    const f = (found ?? {}) as Record<string, unknown>
    return this.cosmetics(url, {
      classes: strings(f.classes),
      ids: strings(f.ids),
      hrefs: strings(f.hrefs),
      getRulesFromHostname: false,
      getBaseRules: false,
      getInjectionRules: false,
    })
  }

  private cosmetics(
    url: string,
    opts: Partial<Parameters<FiltersEngine['getCosmeticsFilters']>[0]>,
  ): PageRules {
    if (!this.engine || !originOf(url)) return { css: '', scripts: [] }
    const { hostname, domain } = Request.fromRawDetails({ url })
    const r = this.engine.getCosmeticsFilters({
      url,
      hostname,
      domain,
      getExtendedRules: false,
      ...opts,
    })
    if (r.active === false) return { css: '', scripts: [] }
    // Each script brings its own copy of shared helpers. In the page's global scope those copies
    // would overwrite each other (and the page's own names), so give every script its own scope.
    return { css: r.styles, scripts: r.scripts.map((s) => `(() => {\n${s}\n})()`) }
  }
}

/** Runs in the page to list what the generic hiding rules key on. */
const SCAN = `(() => {
  const classes = new Set(), ids = new Set(), hrefs = new Set()
  for (const e of document.querySelectorAll('[class],[id],a[href]')) {
    for (const c of e.classList) classes.add(c)
    if (e.id) ids.add(String(e.id))
    if (e.localName === 'a' && e.hasAttribute('href')) hrefs.add(e.getAttribute('href'))
  }
  return { classes: [...classes], ids: [...ids], hrefs: [...hrefs] }
})()`

/**
 * Applies the lists to pages. Everything is driven from the main process, because page views
 * have no preload (see the security baseline).
 */
export class PageBlocker {
  constructor(
    private readonly lists: Adblock,
    private readonly sites: AdblockStore,
    private readonly enabled: () => boolean,
    /** Asked first: Electron has room for just one of these request filters per session. */
    private readonly guard: Pick<SiteGuard, 'check'>,
  ) {}

  /** Did the user turn blocking off for this site? */
  isLetThrough(pageUrl: string): boolean {
    return this.enabled() && !this.sites.isOn(pageUrl)
  }

  isOn(pageUrl: string): boolean {
    return this.enabled() && this.sites.isOn(pageUrl)
  }

  /** Filter the session's requests. `onBlocked` gets the page a blocked request came from. */
  attach(ses: Session, onBlocked: (wc: WebContents, page: string) => void): void {
    ses.webRequest.onBeforeRequest(
      { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
      (d, callback) => {
        const guarded = this.guard.check(d)
        if (guarded) return callback(guarded)
        if (d.resourceType === 'mainFrame') return callback({})
        const wc = d.webContents && !d.webContents.isDestroyed() ? d.webContents : null
        const initiator = originOf(d.initiatorOrigin ?? '')
        // A new page's first requests can come before its tab has the new address, so a top frame
        // speaks for itself. Workers have no page, so their own origin stands in for it.
        const topFrame = d.frame && !d.frame.parent
        const shown = wc && !(topFrame && initiator) ? wc.getURL() : (initiator ?? '')
        // An article in reader mode still has the pictures, and the rules, of the site it is from.
        const page = readerSource(shown) ?? shown
        // Our own UI, internal pages and downloads of the lists are not a site's requests.
        if (!originOf(page) || !this.isOn(page)) return callback({})
        const v = this.lists.check(d.url, d.resourceType, initiator ?? page)
        if (!v.block) return callback({})
        if (wc) onBlocked(wc, page)
        callback(v.redirect ? { redirectURL: v.redirect } : { cancel: true })
      },
    )
  }

  /** A new document has started in the tab. */
  pageStarted(wc: WebContents): void {
    const url = wc.getURL()
    if (!originOf(url) || !this.isOn(url)) return
    const { css, scripts } = this.lists.forPage(url)
    this.hide(wc, css)
    // On the frame, because webContents.executeJavaScript would wait until the page has loaded.
    for (const s of scripts) void wc.mainFrame.executeJavaScript(s).catch(() => {})
  }

  /** The document has been parsed, or has finished loading. */
  async pageParsed(wc: WebContents): Promise<void> {
    const url = wc.getURL()
    if (!this.lists.ready || !originOf(url) || !this.isOn(url)) return
    try {
      const found: unknown = await wc.mainFrame.executeJavaScript(SCAN)
      if (wc.isDestroyed() || wc.getURL() !== url) return
      this.hide(wc, this.lists.forContent(url, found).css)
    } catch {
      // The page went away while we were looking at it.
    }
  }

  private hide(wc: WebContents, css: string): void {
    if (css) void wc.insertCSS(css, { cssOrigin: 'user' }).catch(() => {})
  }
}
