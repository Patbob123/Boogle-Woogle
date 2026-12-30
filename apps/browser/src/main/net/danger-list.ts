import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

const LISTS = [
  // From OpenPhish, PhishTank and IPThreat.
  'https://malware-filter.gitlab.io/malware-filter/phishing-filter-domains.txt',
  // From URLhaus: sites that are spreading malware right now.
  'https://malware-filter.gitlab.io/malware-filter/urlhaus-filter-domains-online.txt',
]
/** They are published twice a day. */
const MAX_AGE = 12 * 3_600_000
/** Far fewer than there ever are, so something other than the lists was sent. */
const MIN_SITES = 1000

/** One host per line; `#` starts a comment. Lines that aren't a host are left out. */
export function parseHosts(text: string): Set<string> {
  const hosts = new Set<string>()
  for (const line of text.split('\n')) {
    const host = line.trim().toLowerCase()
    if (/^[a-z0-9_-]+(\.[a-z0-9_-]+)+$/.test(host)) hosts.add(host)
  }
  return hosts
}

/** Sites known for phishing or malware. Looked up on this computer: no address is sent anywhere. */
export class DangerList {
  private hosts = new Set<string>()

  constructor(
    private readonly file: string,
    private readonly fetch: (url: string) => Promise<Response>,
  ) {}

  /** Load the list saved by an earlier run. */
  async load(): Promise<void> {
    // Not there on the first run: refresh() gets it.
    this.hosts = parseHosts(await readFile(this.file, 'utf8').catch(() => ''))
  }

  get ready(): boolean {
    return this.hosts.size > 0
  }

  /** Get a new list if there is none or it is old. Failing keeps the old one. */
  async refresh(): Promise<void> {
    const age = await stat(this.file).then(
      (s) => Date.now() - s.mtimeMs,
      () => Number.POSITIVE_INFINITY,
    )
    if (this.ready && age < MAX_AGE) return
    try {
      const texts = await Promise.all(
        LISTS.map(async (url) => {
          const res = await this.fetch(url)
          if (!res.ok) throw new Error(`${url} answered ${res.status}`)
          return res.text()
        }),
      )
      const hosts = parseHosts(texts.join('\n'))
      if (hosts.size < MIN_SITES) throw new Error(`only ${hosts.size} sites were sent`)
      this.hosts = hosts
      await mkdir(dirname(this.file), { recursive: true })
      // Write beside it and rename, so a crash never leaves half a file.
      await writeFile(`${this.file}.new`, [...hosts].join('\n'))
      await rename(`${this.file}.new`, this.file)
    } catch (e) {
      console.warn(
        'The list of dangerous sites was not updated:',
        e instanceof Error ? e.message : e,
      )
    }
  }

  /** Is this host, or a domain it belongs to, on the list? */
  has(hostname: string): boolean {
    let host = hostname.toLowerCase().replace(/\.$/, '')
    for (;;) {
      if (this.hosts.has(host)) return true
      const dot = host.indexOf('.')
      if (dot < 0) return false
      host = host.slice(dot + 1)
    }
  }
}
