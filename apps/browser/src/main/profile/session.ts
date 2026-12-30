import { Split, TabGroup } from '@boogle/protocol'
import { z } from 'zod'
import { isTabUrl } from '../url'
import type { Db } from './db'

const SavedTab = z.object({
  url: z.string().refine(isTabUrl),
  title: z.string(),
  pinned: z.boolean(),
  /** Which of the window's groups it is in. */
  group: z.number().int().nullable().default(null),
})
export type SavedTab = z.infer<typeof SavedTab>

const SavedWindow = z.object({
  tabs: z.array(SavedTab).min(1),
  active: z.number().int().min(0),
  groups: z.array(TabGroup).default([]),
  /** Here `left` and `right` are places in `tabs`. */
  splits: z.array(Split).default([]),
})
export type SavedWindow = z.infer<typeof SavedWindow>

/** The open windows and tabs, saved as they change so they survive both a quit and a crash. */
export class SessionStore {
  private timer: NodeJS.Timeout | null = null
  private frozen = false
  /** What is on disk. Most changes to tabs, like loading or a count, change nothing that is saved. */
  private saved = ''

  constructor(
    private readonly db: Db,
    private readonly snapshot: () => SavedWindow[],
  ) {}

  load(): SavedWindow[] {
    const row = this.db.prepare('SELECT value FROM session WHERE id = 1').get() as
      | { value: string }
      | undefined
    try {
      const parsed = z.array(SavedWindow).safeParse(JSON.parse(row?.value ?? '[]'))
      return parsed.success ? parsed.data : []
    } catch {
      return []
    }
  }

  /** Something changed: save shortly. */
  touch(): void {
    if (this.frozen || this.timer) return
    this.timer = setTimeout(() => this.save(), 400)
  }

  /** Save immediately, for a change that won't be visible a moment from now. */
  flush(): void {
    this.save()
  }

  /** Save for the last time, before windows start tearing their tabs down. */
  freeze(): void {
    if (this.frozen) return
    this.save()
    this.frozen = true
  }

  private save(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (this.frozen) return
    const windows = this.snapshot()
    // No normal windows left (only private ones, or none): keep what was saved last.
    if (!windows.length) return
    const value = JSON.stringify(windows)
    if (value === this.saved) return
    this.db.prepare('INSERT OR REPLACE INTO session (id, value) VALUES (1, ?)').run(value)
    this.saved = value
  }
}
