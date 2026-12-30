import type { PermissionKind, PermissionPrompt } from '@boogle/protocol'
import type { Session, WebContents } from 'electron'
import type { Db } from '../profile/db'

export class PermissionStore {
  constructor(private readonly db: Db) {}

  get(origin: string, kind: PermissionKind): boolean | undefined {
    const row = this.db
      .prepare('SELECT allow FROM permissions WHERE origin = ? AND permission = ?')
      .get(origin, kind) as { allow: number } | undefined
    return row ? !!row.allow : undefined
  }

  set(origin: string, kind: PermissionKind, allow: boolean): void {
    this.db
      .prepare('INSERT OR REPLACE INTO permissions (origin, permission, allow) VALUES (?, ?, ?)')
      .run(origin, kind, allow ? 1 : 0)
  }

  /** Every site that has been given an answer, in alphabetical order. */
  origins(): string[] {
    const rows = this.db.prepare('SELECT DISTINCT origin FROM permissions').all()
    const name = (o: string) => o.replace(/^https?:\/\/(www\.)?/, '')
    return (rows as { origin: string }[])
      .map((r) => r.origin)
      .sort((a, b) => name(a).localeCompare(name(b)))
  }

  forOrigin(origin: string): { kind: PermissionKind; allow: boolean }[] {
    const rows = this.db
      .prepare('SELECT permission, allow FROM permissions WHERE origin = ? ORDER BY permission')
      .all(origin) as { permission: PermissionKind; allow: number }[]
    return rows.map((r) => ({ kind: r.permission, allow: !!r.allow }))
  }

  reset(origin: string, kind?: PermissionKind): void {
    if (kind) {
      this.db
        .prepare('DELETE FROM permissions WHERE origin = ? AND permission = ?')
        .run(origin, kind)
    } else this.db.prepare('DELETE FROM permissions WHERE origin = ?').run(origin)
  }

  clear(): void {
    this.db.exec('DELETE FROM permissions')
  }
}

/** Harmless enough that Chromium doesn't ask either; for the screen, choosing what to share is the answer. */
const ALWAYS = new Set(['clipboard-sanitized-write', 'pointerLock', 'display-capture'])

/**
 * Maps one of Electron's permission names to the things we ask the user about.
 * null means "not something we offer": it is denied.
 */
export function kindsFor(
  permission: string,
  mediaTypes: readonly string[],
): PermissionKind[] | null {
  switch (permission) {
    case 'media': {
      const kinds: PermissionKind[] = []
      if (mediaTypes.includes('video')) kinds.push('camera')
      if (mediaTypes.includes('audio')) kinds.push('microphone')
      return kinds.length ? kinds : null
    }
    case 'geolocation':
    case 'notifications':
    case 'fullscreen':
      return [permission]
    case 'clipboard-read':
      return ['clipboard']
    default:
      return null
  }
}

export function originOf(url: string): string | null {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : null
  } catch {
    return null
  }
}

type Ask = (wc: WebContents, origin: string, kinds: PermissionKind[]) => Promise<boolean>

/** Put every permission decision of `ses` behind the store and, when undecided, the user. */
export function attachPermissions(
  ses: Session,
  store: PermissionStore,
  ask: Ask,
  /** The page may use the camera or microphone from now on. */
  onCapture: (wc: WebContents) => void,
  /** Something in the page, like a frame, has a link for another program. */
  onExternal: (wc: WebContents, url: string) => void,
): void {
  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    if (ALWAYS.has(permission)) return callback(true)
    if (permission === 'openExternal' && wc && 'externalURL' in details && details.externalURL)
      onExternal(wc, details.externalURL)
    const media = 'mediaTypes' in details ? (details.mediaTypes ?? []) : []
    const kinds = kindsFor(permission, media)
    const origin = originOf(details.requestingUrl ?? '')
    if (!kinds || !origin || !wc) return callback(false)
    const known = kinds.map((k) => store.get(origin, k))
    if (known.includes(false)) return callback(false)
    const open = kinds.filter((_, i) => known[i] === undefined)
    const answer = (allow: boolean) => {
      if (allow && permission === 'media') onCapture(wc)
      callback(allow)
    }
    if (!open.length) return answer(true)
    void ask(wc, origin, open).then(answer)
  })

  ses.setPermissionCheckHandler((_wc, permission, requestingOrigin, details) => {
    if (ALWAYS.has(permission)) return true
    const kinds = kindsFor(permission, details.mediaType ? [details.mediaType] : [])
    const origin = originOf(requestingOrigin)
    return !!kinds && !!origin && kinds.every((k) => store.get(origin, k) === true)
  })
}

interface Waiting {
  prompt: PermissionPrompt
  tabId: number
  resolve: (allow: boolean) => void
}

/** The unanswered prompts of one window. */
export class PromptQueue {
  private waiting: Waiting[] = []
  private nextId = 1

  constructor(
    private readonly store: PermissionStore,
    private readonly onChange: () => void,
  ) {}

  ask(tabId: number, origin: string, kinds: PermissionKind[]): Promise<boolean> {
    return new Promise((resolve) => {
      this.waiting.push({ prompt: { id: this.nextId++, origin, kinds }, tabId, resolve })
      this.onChange()
    })
  }

  /** The prompt to show while `tabId` is the active tab. */
  current(tabId: number | null): PermissionPrompt | null {
    return this.waiting.find((w) => w.tabId === tabId)?.prompt ?? null
  }

  answer(id: number, answer: 'allow' | 'block' | 'dismiss'): void {
    const i = this.waiting.findIndex((w) => w.prompt.id === id)
    const [w] = i < 0 ? [] : this.waiting.splice(i, 1)
    if (!w) return
    if (answer !== 'dismiss') {
      for (const k of w.prompt.kinds) this.store.set(w.prompt.origin, k, answer === 'allow')
    }
    w.resolve(answer === 'allow')
    this.onChange()
  }

  /** The tab navigated away or closed: its questions are moot. Nothing is remembered. */
  drop(tabId: number): void {
    const gone = this.waiting.filter((w) => w.tabId === tabId)
    if (!gone.length) return
    this.waiting = this.waiting.filter((w) => w.tabId !== tabId)
    for (const w of gone) w.resolve(false)
    this.onChange()
  }
}
