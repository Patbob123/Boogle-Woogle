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
  cookies: 'Read and change cookies on the sites it can access',
  downloads: 'Manage your downloads',
  geolocation: 'See your location',
  history: 'Read your browsing history',
  nativeMessaging: 'Talk to other programs on this computer',
  notifications: 'Show notifications',
  tabs: 'See the addresses and titles of your tabs',
  webNavigation: 'See which pages you visit',
}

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
  for (const p of permissions) if (WORDS[p]) out.push(WORDS[p])
  return out
}

/** null when this is not a manifest boogle can load. */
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

/** A badge colour as extensions give it: a CSS hex colour or [r, g, b, a]. */
export function badgeColor(v: unknown): string | null {
  if (typeof v === 'string') return /^#[0-9a-f]{3,8}$/i.test(v) ? v : null
  if (Array.isArray(v) && v.length >= 3 && v.every((n) => Number.isInteger(n) && n >= 0 && n < 256))
    return `rgb(${v.slice(0, 3).join(' ')})`
  return null
}
