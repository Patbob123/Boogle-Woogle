/** The parts of a manifest we show before installing. It is somebody else's file, so trust nothing. */
export interface ManifestSummary {
  name: string
  version: string
  /** What the extension will be able to do, in plain words. */
  access: string[]
}

const WORDS: Record<string, string> = {
  bookmarks: 'Read and change your bookmarks',
  clipboardRead: 'Read what you copy',
  debugger: 'Take full control of any page',
  cookies: 'Read and change cookies on the sites it can access',
  downloads: 'Manage your downloads',
  geolocation: 'See your location',
  history: 'Read your browsing history',
  management: 'Manage your other extensions',
  nativeMessaging: 'Talk to other programs on this computer',
  notifications: 'Show notifications',
  proxy: 'Route your traffic through another server',
  tabs: 'See the addresses and titles of your tabs',
  webNavigation: 'See which pages you visit',
}

/** Not worth a line: harmless, or meaningless without the site access that is listed anyway. */
const QUIET = new Set(
  `activeTab alarms clipboardWrite contextMenus declarativeNetRequest declarativeNetRequestWithHostAccess
  favicon fontSettings idle offscreen power scripting sidePanel storage tts unlimitedStorage webRequest
  webRequestAuthProvider webRequestBlocking`.split(/\s+/),
)

const list = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []

const isHost = (p: string) => p === '<all_urls>' || p.includes('://')

/** Turns permission names and site patterns into sentences. */
export function describeAccess(permissions: string[], origins: string[]): string[] {
  const hosts = [...origins, ...permissions.filter(isHost)]
  const out: string[] = []
  if (hosts.some((h) => h === '<all_urls>' || /^(\*|https?):\/\/\*\//.test(h))) {
    out.push('Read and change everything on every site you visit')
  } else if (hosts.length) {
    const names = [...new Set(hosts.map((h) => h.replace(/^[^:]+:\/\//, '').replace(/\/.*$/, '')))]
    out.push(`Read and change your data on ${names.join(', ')}`)
  }
  for (const p of permissions) {
    if (WORDS[p]) out.push(WORDS[p])
    else if (!isHost(p) && !QUIET.has(p)) out.push(`Use “${p}”`)
  }
  return out
}

/** null when this is not a manifest boogle can load (themes and Chrome apps included). */
export function summarizeManifest(json: string): ManifestSummary | null {
  let m: Record<string, unknown>
  try {
    m = JSON.parse(json)
  } catch {
    return null
  }
  if (typeof m !== 'object' || m === null) return null
  if (typeof m.name !== 'string' || typeof m.version !== 'string') return null
  if (m.manifest_version !== 2 && m.manifest_version !== 3) return null
  if (m.theme || m.app) return null
  const scripts = Array.isArray(m.content_scripts) ? m.content_scripts : []
  const origins = [
    ...list(m.host_permissions),
    ...scripts.flatMap((s) => list((s as { matches?: unknown } | null)?.matches)),
  ]
  return {
    name: m.name,
    version: m.version,
    access: describeAccess(list(m.permissions), origins),
  }
}

/** The message file that a manifest with a translated name ("__MSG_key__") refers to. */
export function translatedName(json: string): { key: string; file: string } | null {
  const m = JSON.parse(json) as { name?: unknown; default_locale?: unknown }
  const key = /^__MSG_(\w+)__$/.exec(String(m.name))?.[1]
  if (!key || typeof m.default_locale !== 'string' || !/^[\w-]+$/.test(m.default_locale))
    return null
  return { key: key.toLowerCase(), file: `_locales/${m.default_locale}/messages.json` }
}

/** A badge colour as extensions give it: a CSS hex colour or [r, g, b, a]. */
export function badgeColor(v: unknown): string | null {
  if (typeof v === 'string') return /^#[0-9a-f]{3,8}$/i.test(v) ? v : null
  if (Array.isArray(v) && v.length >= 3 && v.every((n) => Number.isInteger(n) && n >= 0 && n < 256))
    return `rgb(${v.slice(0, 3).join(' ')})`
  return null
}
