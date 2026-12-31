import { z } from 'zod'
import { PermissionKind } from './ipc'

export const SearchEngineId = z.enum(['duckduckgo', 'google', 'brave', 'startpage', 'bing'])
export type SearchEngineId = z.infer<typeof SearchEngineId>

/** Minutes a background tab stays awake; 0 is for ever. */
export const SleepAfter = z.literal([0, 15, 30, 60, 180])
export type SleepAfter = z.infer<typeof SleepAfter>

/** How solid the window is, in percent; the rest is what lies behind it. */
export const WindowOpacity = z.literal([100, 80, 55, 35])
export type WindowOpacity = z.infer<typeof WindowOpacity>

/** How solid menus are, in percent; the rest is a blurred picture of the page. */
export const MenuOpacity = z.literal([100, 85, 70, 55])
/** In pixels. */
export const MenuBlur = z.literal([6, 14, 28])

/** Where the colours come from. `desktop` is the user's own theme file, or dark without one. */
export const ThemeMode = z.enum(['desktop', 'system', 'dark', 'light'])
export type ThemeMode = z.infer<typeof ThemeMode>

/** Where mailto: links go. `ask` until the user has chosen; `program` is one on this computer. */
export const MailApp = z.enum(['ask', 'gmail', 'outlook', 'yahoo', 'proton', 'program'])
export type MailApp = z.infer<typeof MailApp>

export const Settings = z.object({
  searchEngine: SearchEngineId.default('duckduckgo'),
  searchSuggestions: z.boolean().default(true),
  restoreSession: z.boolean().default(true),
  showBookmarksBar: z.boolean().default(true),
  /** Ask where to put every download, and what to call it. */
  askDownload: z.boolean().default(true),
  blockAds: z.boolean().default(true),
  /** Ask before opening a site that has no encrypted connection. */
  httpsOnly: z.boolean().default(true),
  /** Ask before opening a site known for phishing or malware. */
  warnDangerous: z.boolean().default(true),
  mailApp: MailApp.default('ask'),
  sleepAfter: SleepAfter.default(60),
  windowOpacity: WindowOpacity.default(55),
  menuOpacity: MenuOpacity.default(70),
  menuBlur: MenuBlur.default(14),
  theme: ThemeMode.default('desktop'),
  /** A picture of the page when the mouse rests on its tab. */
  tabPreviews: z.boolean().default(true),
  /** Memory use and the cleaner on the new tab page. */
  homeMemory: z.boolean().default(true),
  /** Hide the bars until the mouse reaches their edge of the window. */
  compact: z.boolean().default(false),
  /** Zen Mode: tabs and controls in a sidebar instead of along the top. */
  zen: z.boolean().default(false),
  zenSide: z.enum(['left', 'right']).default('right'),
  /** The buttons that minimize, maximize and close the window. */
  buttonStyle: z.enum(['icons', 'dots']).default('icons'),
  buttonSide: z.enum(['left', 'right']).default('left'),
  buttonColours: z.boolean().default(true),
  buttonMinimize: z.boolean().default(true),
  buttonMaximize: z.boolean().default(true),
  buttonClose: z.boolean().default(true),
})
export type Settings = z.infer<typeof Settings>

export const SettingName = Settings.keyof()
export type SettingName = z.infer<typeof SettingName>

/** The change a form field asks for; null when the setting doesn't take that value. */
export function settingPatch(
  name: SettingName,
  value: string | undefined,
): Partial<Settings> | null {
  const now = Settings.parse({})[name]
  const typed =
    typeof now === 'boolean' ? value === 'on' : typeof now === 'number' ? Number(value) : value
  // Without a value the schema would fill in the default.
  if (typed === undefined) return null
  const parsed = Settings.shape[name].safeParse(typed)
  return parsed.success ? { [name]: parsed.data } : null
}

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
 * How much the cleaner erases. min: saved copies of files and the list of downloads. med: history as well.
 * max: cookies and site data too, which signs the user out everywhere.
 */
export const CleanLevel = z.enum(['min', 'med', 'max'])
export type CleanLevel = z.infer<typeof CleanLevel>

/** What the new tab page's memory card asks for. It gets JSON back. */
export const MemoryAction = z.discriminatedUnion('action', [
  /** `all` also counts what the cleaner could erase. */
  z.object({ action: z.literal('memory.info'), all: checkbox }),
  z.object({ action: z.literal('memory.sleep') }),
  z.object({ action: z.literal('memory.clean'), level: CleanLevel }),
  /** Go to a tab. */
  z.object({ action: z.literal('memory.tab'), id }),
])
export type MemoryAction = z.infer<typeof MemoryAction>

/** Sizes are in words already. */
export interface MemoryInfo {
  used: string
  computer: string
  /** 0 to 1. */
  share: number
  /** The tabs of the window that use the most. */
  tabs: { id: number; title: string; icon: string | null; size: string }[]
  /** What each level erases, and how much of it there is. */
  parts?: { level: CleanLevel; name: string; size: string }[]
}

/**
 * Forms posted by the internal boogle:// pages, discriminated by their `action` field.
 * Field values arrive as strings.
 */
export const PageAction = z.discriminatedUnion('action', [
  /** One setting. A switch that is off sends no value, as HTML has it. */
  z.object({
    action: z.literal('settings.save'),
    name: SettingName,
    value: z.string().max(100).optional(),
  }),
  z.object({
    action: z.literal('permission.set'),
    origin: z.string().min(1).max(2048),
    kind: PermissionKind,
    value: z.enum(['ask', 'allow', 'block']),
  }),
  z.object({
    action: z.literal('import.run'),
    /** Which browser profile, by the id the page was given. */
    source: z.string().min(1).max(500),
    bookmarks: checkbox,
    history: checkbox,
    settings: checkbox,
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
