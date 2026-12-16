import type { PermissionKind } from '@boogle/protocol'

export const PERMISSION_LABELS: Record<PermissionKind, string> = {
  camera: 'Camera',
  microphone: 'Microphone',
  geolocation: 'Location',
  notifications: 'Notifications',
  clipboard: 'Read the clipboard',
  fullscreen: 'Full screen',
}

export interface UrlDisplay {
  kind: 'empty' | 'secure' | 'insecure' | 'other'
  /** The part to emphasise (the domain). */
  host: string
  /** Path, query and hash, shown muted. */
  rest: string
}

/** How the omnibox shows a URL when it isn't being edited: scheme hidden, domain highlighted. */
export function describeUrl(url: string): UrlDisplay {
  if (!url) return { kind: 'empty', host: '', rest: '' }
  try {
    const u = new URL(url)
    if (u.protocol !== 'https:' && u.protocol !== 'http:')
      return { kind: 'other', host: url, rest: '' }
    const host = u.host.replace(/^www\./, '')
    const rest = u.pathname === '/' && !u.search && !u.hash ? '' : u.pathname + u.search + u.hash
    return { kind: u.protocol === 'https:' ? 'secure' : 'insecure', host, rest }
  } catch {
    return { kind: 'other', host: url, rest: '' }
  }
}
