import { z } from 'zod'

export const SearchEngineId = z.enum(['duckduckgo', 'google', 'brave', 'startpage', 'bing'])
export type SearchEngineId = z.infer<typeof SearchEngineId>

/** Minutes a background tab stays awake; 0 is for ever. */
export const SleepAfter = z.literal([0, 15, 30, 60, 180])
export type SleepAfter = z.infer<typeof SleepAfter>

/** How solid the window is, in percent; the rest is what lies behind it. */
export const WindowOpacity = z.literal([100, 80, 55, 35])
export type WindowOpacity = z.infer<typeof WindowOpacity>

/** Where the colours come from. `desktop` is the user's own theme file, or dark without one. */
export const ThemeMode = z.enum(['desktop', 'system', 'dark', 'light'])
export type ThemeMode = z.infer<typeof ThemeMode>

export const Settings = z.object({
  searchEngine: SearchEngineId.default('duckduckgo'),
  searchSuggestions: z.boolean().default(true),
  restoreSession: z.boolean().default(true),
  showBookmarksBar: z.boolean().default(true),
  blockAds: z.boolean().default(true),
  /** Ask before opening a site that has no encrypted connection. */
  httpsOnly: z.boolean().default(true),
  /** Ask before opening a site known for phishing or malware. */
  warnDangerous: z.boolean().default(true),
  sleepAfter: SleepAfter.default(60),
  windowOpacity: WindowOpacity.default(55),
  theme: ThemeMode.default('desktop'),
  /** Hide the bars until the mouse reaches the top of the window. */
  compact: z.boolean().default(false),
})
export type Settings = z.infer<typeof Settings>

/** A checkbox in an HTML form: present when ticked, absent otherwise. */
const checkbox = z
  .literal('on')
  .optional()
  .transform((v) => v === 'on')

const id = z.coerce.number().int().positive()
/** A folder picker: empty means the bookmarks bar. */
const folder = z
  .string()
  .regex(/^\d*$/)
  .transform((v) => (v ? Number(v) : null))

/**
 * Forms posted by the internal boogle:// pages, discriminated by their `action` field.
 * Field values arrive as strings.
 */
export const PageAction = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('settings.save'),
    searchEngine: SearchEngineId,
    searchSuggestions: checkbox,
    restoreSession: checkbox,
    showBookmarksBar: checkbox,
    blockAds: checkbox,
    httpsOnly: checkbox,
    warnDangerous: checkbox,
    sleepAfter: z.coerce.number().pipe(SleepAfter),
    windowOpacity: z.coerce.number().pipe(WindowOpacity),
    theme: ThemeMode,
    compact: checkbox,
  }),
  z.object({ action: z.literal('browser.default') }),
  z.object({ action: z.literal('history.delete'), url: z.string().max(8192) }),
  z.object({ action: z.literal('bookmarks.import') }),
  z.object({ action: z.literal('site.remove'), domain: z.string().min(1).max(255) }),
  z.object({
    action: z.literal('data.clear'),
    range: z.enum(['hour', 'day', 'week', 'all']),
    history: checkbox,
    cookies: checkbox,
    cache: checkbox,
    permissions: checkbox,
  }),
  z.object({ action: z.literal('extensions.add') }),
  z.object({ action: z.literal('extensions.remove'), path: z.string().min(1).max(4096) }),
  z.object({ action: z.literal('extensions.update'), path: z.string().min(1).max(4096) }),
  z.object({
    action: z.literal('extensions.enable'),
    path: z.string().min(1).max(4096),
    on: checkbox,
  }),
  z.object({ action: z.literal('bookmarks.remove'), id }),
  z.object({
    action: z.literal('bookmarks.folder'),
    title: z.string().trim().min(1).max(500),
    parent: folder,
  }),
  z.object({
    action: z.literal('bookmarks.update'),
    id,
    title: z.string().trim().max(500),
    url: z
      .string()
      .max(8192)
      .regex(/^https?:\/\//i)
      .optional(),
    parent: folder,
  }),
])
export type PageAction = z.infer<typeof PageAction>
