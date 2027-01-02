import { z } from 'zod'
import { GROUP_COLOURS, PERMISSION_KINDS } from './names'

export const NavigateRequest = z.object({
  url: z.string().min(1).max(8192),
})
export type NavigateRequest = z.infer<typeof NavigateRequest>

/** What a tab's page looks like, as a data: URL. */
export interface Backdrop {
  id: number
  image: string
}

/** What shows when the mouse rests on a tab. */
export interface TabPreview {
  /** A data: URL; null if the page hasn't been on screen since it loaded. */
  image: string | null
  /** Bytes of memory its page uses; null when it isn't loaded. */
  memory: number | null
}

/** The buttons for favourite sites at the top of Zen Mode's sidebar. */
export interface LauncherItem {
  id: number
  title: string
  url: string
  icon: string | null
}

export const LauncherAction = z.discriminatedUnion('type', [
  /** Goes to the tab that has the site open, if there is one. */
  z.object({ type: z.literal('open'), id: z.number().int(), newTab: z.boolean() }),
  z.object({ type: z.literal('menu'), id: z.number().int() }),
  /** Add the page of a tab, in front of another button or at the end. */
  z.object({
    type: z.literal('add'),
    tab: z.number().int(),
    before: z.number().int().nullable().optional(),
  }),
  /** A bookmark, or all links in a folder. */
  z.object({
    type: z.literal('addBookmark'),
    id: z.number().int(),
    before: z.number().int().nullable().optional(),
  }),
  z.object({
    type: z.literal('addUrl'),
    url: z.string().max(8192),
    title: z.string().max(1000),
  }),
  z.object({ type: z.literal('remove'), id: z.number().int() }),
  z.object({
    type: z.literal('place'),
    id: z.number().int(),
    before: z.number().int().nullable(),
  }),
])
export type LauncherAction = z.infer<typeof LauncherAction>

/** Something the user has to decide before anything else in the window. */
export const Question = z.object({
  id: z.number().int(),
  icon: z.enum(['leave', 'external', 'mail', 'fire', 'download']),
  title: z.string(),
  detail: z.string(),
  /** The first one changes nothing, and is what Escape means. */
  buttons: z
    .array(z.object({ label: z.string(), look: z.enum(['main', 'danger']).optional() }))
    .min(1),
})
export type Question = z.infer<typeof Question>

export const QuestionAnswer = z.object({ id: z.number().int(), button: z.number().int().min(0) })
export type QuestionAnswer = z.infer<typeof QuestionAnswer>

export const WindowControl = z.enum(['minimize', 'maximize', 'close'])
export type WindowControl = z.infer<typeof WindowControl>

/** Pushed to the chrome UI when the window changes (fullscreen drops the inset and radius). */
export const WindowLayout = z.object({
  fullscreen: z.boolean(),
  maximized: z.boolean(),
  /** The window's corners and edge are drawn by the system. */
  square: z.boolean(),
  private: z.boolean(),
  /** The window's own buttons, in the order they are in. */
  buttons: z.object({
    style: z.enum(['icons', 'dots']),
    side: z.enum(['left', 'right']),
    colours: z.boolean(),
    shown: z.array(WindowControl),
  }),
  menuOpacity: z.number(),
  menuBlur: z.number(),
  /** How solid the window is, in percent. */
  opacity: z.number(),
  /** Compact mode is hiding the bars: they only show, over the page, when asked for. */
  compact: z.boolean(),
  /** It is switched on, also where the bars stay, like on the new tab page. */
  compactOn: z.boolean(),
  /** Zen Mode: the bars are a sidebar on this side. */
  zen: z.enum(['left', 'right']).nullable(),
  /** The browser engine has a newer version, which mostly means security fixes. */
  updateReady: z.boolean(),
  /** Show a picture of the page when the mouse rests on a tab. */
  previews: z.boolean(),
  /** CSS variables with the theme's colours. */
  theme: z.record(z.string(), z.string()),
})
export type WindowLayout = z.infer<typeof WindowLayout>

export const TabInfo = z.object({
  id: z.number().int(),
  title: z.string(),
  url: z.string(),
  favicon: z.string().nullable(),
  loading: z.boolean(),
  audible: z.boolean(),
  muted: z.boolean(),
  pinned: z.boolean(),
  /** Page zoom in percent (100 = normal). */
  zoom: z.number().int(),
  /** Ads and trackers blocked since the page was opened; null when the user lets this site through. */
  blocked: z.number().int().nullable(),
  /** Not loaded: put to sleep, or restored and not shown yet. */
  asleep: z.boolean(),
  /** Reader mode: not for this page, on offer, or showing. */
  reader: z.enum(['no', 'offer', 'on']),
  /** The tab it shares the page area with in split view. */
  partner: z.number().int().nullable(),
  /** The id of its group. */
  group: z.number().int().nullable(),
})
export type TabInfo = z.infer<typeof TabInfo>

export const GroupColour = z.enum(GROUP_COLOURS)
export type GroupColour = z.infer<typeof GroupColour>

export const TabGroup = z.object({
  id: z.number().int(),
  name: z.string().max(60),
  colour: GroupColour,
  /** Only its name shows, and the active tab if that is one of its. */
  collapsed: z.boolean(),
})
export type TabGroup = z.infer<typeof TabGroup>

/** Two tabs next to each other. */
export const Split = z.object({
  left: z.number().int(),
  right: z.number().int(),
  /** The left one's share of the width. */
  ratio: z.number().min(0.2).max(0.8),
})
export type Split = z.infer<typeof Split>

/** The "Add to Boogle" button on an extension's Chrome Web Store page. */
export const StoreOffer = z.object({
  state: z.enum(['add', 'adding', 'added']),
  /** Download progress, 0 to 1. */
  progress: z.number(),
})
export type StoreOffer = z.infer<typeof StoreOffer>

/** Everything the chrome UI needs to draw the tab strip and the toolbar. */
export const TabsState = z.object({
  tabs: z.array(TabInfo),
  activeId: z.number().int().nullable(),
  canGoBack: z.boolean(),
  canGoForward: z.boolean(),
  /** Is the active page bookmarked? */
  bookmarked: z.boolean(),
  groups: z.array(TabGroup),
  /** What is on screen in split view; null when it is just the active tab. */
  split: Split.nullable(),
  /** null unless the active page is an extension in the Chrome Web Store. */
  storeOffer: StoreOffer.nullable(),
})
export type TabsState = z.infer<typeof TabsState>

/** A page in a preset, under a name of its own. */
export interface PresetTab {
  id: number
  title: string
  url: string
  icon: string | null
  group: number | null
}

/** Tabs that are saved under a name and opened together. */
export interface Preset {
  id: number
  name: string
  tabs: PresetTab[]
  groups: TabGroup[]
}

const int = z.number().int()
/** Tabs of the window to put in a preset: all, one, or those of a group. */
export const PresetSource = z.discriminatedUnion('type', [
  z.object({ type: z.literal('window') }),
  z.object({ type: z.literal('tab'), id: int }),
  z.object({ type: z.literal('group'), id: int }),
])
export type PresetSource = z.infer<typeof PresetSource>

const presetName = z.string().max(100)
/** `id` is the preset; `before` is the tab in it to put something in front of, or null for the end. */
export const PresetAction = z.discriminatedUnion('type', [
  z.object({ type: z.literal('create'), name: presetName, from: PresetSource.nullable() }),
  z.object({ type: z.literal('open'), id: int }),
  z.object({ type: z.literal('rename'), id: int, name: presetName }),
  z.object({ type: z.literal('remove'), id: int }),
  z.object({
    type: z.literal('add'),
    id: int,
    from: PresetSource,
    before: int.nullable(),
    group: int.nullable(),
  }),
  z.object({ type: z.literal('addUrl'), id: int, url: z.string().max(8192) }),
  z.object({ type: z.literal('openTab'), id: int, tab: int }),
  z.object({ type: z.literal('renameTab'), id: int, tab: int, title: z.string().max(1000) }),
  z.object({ type: z.literal('removeTab'), id: int, tab: int }),
  z.object({
    type: z.literal('placeTab'),
    id: int,
    tab: int,
    before: int.nullable(),
    group: int.nullable(),
  }),
  z.object({ type: z.literal('placeGroup'), id: int, group: int, before: int.nullable() }),
])
export type PresetAction = z.infer<typeof PresetAction>

export const TabAction = z.discriminatedUnion('type', [
  z.object({ type: z.literal('new') }),
  /** Text or a link was dragged from a page to the bars: search for it or open it, here or in a new tab. */
  z.object({ type: z.literal('drop'), text: z.string().min(1).max(8192), here: z.boolean() }),
  z.object({ type: z.literal('close'), id: z.number().int() }),
  z.object({ type: z.literal('activate'), id: z.number().int() }),
  /** Put it in front of another tab, or at the end, and in this group or none. */
  z.object({
    type: z.literal('place'),
    id: z.number().int(),
    before: z.number().int().nullable(),
    group: z.number().int().nullable(),
  }),
  z.object({
    type: z.literal('groupPlace'),
    group: z.number().int(),
    before: z.number().int().nullable(),
  }),
  z.object({ type: z.literal('pin'), id: z.number().int(), pinned: z.boolean() }),
  z.object({ type: z.literal('duplicate'), id: z.number().int() }),
  z.object({ type: z.literal('mute'), id: z.number().int(), muted: z.boolean() }),
  z.object({ type: z.literal('closeOthers'), id: z.number().int() }),
  z.object({ type: z.literal('reopen') }),
  /** Show it next to the active tab. The active tab itself gets a new tab beside it. */
  z.object({ type: z.literal('split'), id: z.number().int() }),
  z.object({ type: z.literal('unsplit'), id: z.number().int() }),
  z.object({ type: z.literal('swapSides'), id: z.number().int() }),
  z.object({ type: z.literal('splitRatio'), id: z.number().int(), ratio: Split.shape.ratio }),
  z.object({ type: z.literal('groupNew'), id: z.number().int() }),
  /** Put a tab in a group; null takes it out. */
  z.object({
    type: z.literal('groupTab'),
    id: z.number().int(),
    group: z.number().int().nullable(),
  }),
  z.object({
    type: z.literal('groupEdit'),
    group: z.number().int(),
    name: TabGroup.shape.name.optional(),
    colour: GroupColour.optional(),
    collapsed: z.boolean().optional(),
  }),
  /** Keep the tabs but not the group. */
  z.object({ type: z.literal('ungroup'), group: z.number().int() }),
  z.object({ type: z.literal('groupClose'), group: z.number().int() }),
])
export type TabAction = z.infer<typeof TabAction>

export const NavAction = z.enum([
  'back',
  'forward',
  'reload',
  'hardReload',
  'stop',
  'home',
  'zoomReset',
  'reader',
])
export type NavAction = z.infer<typeof NavAction>

/** What the "≡" menu can do. */
export const MenuCommand = z.enum([
  'newTab',
  'newWindow',
  'newPrivateWindow',
  'history',
  'bookmarks',
  'downloads',
  'presets',
  'extensions',
  'privacy',
  'burn',
  'screenshot',
  'zoomIn',
  'zoomOut',
  'zoomReset',
  'fullscreen',
  'print',
  'savePdf',
  'find',
  'reader',
  'pip',
  'bookmarksBar',
  'compact',
  'zen',
  'split',
  'settings',
  'about',
  'quit',
])
export type MenuCommand = z.infer<typeof MenuCommand>

export const DownloadInfo = z.object({
  id: z.number().int(),
  name: z.string(),
  received: z.number(),
  /** 0 when the server didn't say. */
  total: z.number(),
  state: z.enum(['progressing', 'completed', 'cancelled', 'interrupted']),
  /** Opening it can run a program. */
  program: z.boolean(),
  /** It came over a connection that isn't encrypted, so it may have been changed on the way. */
  insecure: z.boolean(),
})
export type DownloadInfo = z.infer<typeof DownloadInfo>

export const DownloadAction = z.object({
  type: z.enum(['open', 'show', 'cancel', 'remove', 'clear']),
  id: z.number().int(),
})
export type DownloadAction = z.infer<typeof DownloadAction>

export const FindAction = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('find'),
    text: z.string().min(1).max(500),
    forward: z.boolean(),
    /** false for a new search, true to step to the next match of the same text. */
    next: z.boolean(),
  }),
  z.object({ type: z.literal('stop') }),
])
export type FindAction = z.infer<typeof FindAction>

export const FindResult = z.object({ ordinal: z.number().int(), matches: z.number().int() })
export type FindResult = z.infer<typeof FindResult>

export const HistoryDirection = z.enum(['back', 'forward'])
export type HistoryDirection = z.infer<typeof HistoryDirection>

export const HistoryEntry = z.object({
  index: z.number().int(),
  title: z.string(),
  url: z.string(),
})
export type HistoryEntry = z.infer<typeof HistoryEntry>

export const HistoryGo = z.object({ index: z.number().int().min(0) })
export type HistoryGo = z.infer<typeof HistoryGo>

export const BookmarksBar = z.object({
  visible: z.boolean(),
  items: z.array(
    z.object({
      id: z.number().int(),
      title: z.string(),
      /** null for a folder. */
      url: z.string().nullable(),
      /** The site's icon as a data: URL, once it has been visited. */
      icon: z.string().nullable(),
    }),
  ),
})
export type BookmarksBar = z.infer<typeof BookmarksBar>

const bookmarkId = z.number().int()
/** null means the bookmarks bar itself. */
const bookmarkFolder = bookmarkId.nullable()

export const BookmarkAction = z.discriminatedUnion('type', [
  /** A folder opens as a menu. */
  z.object({ type: z.literal('open'), id: bookmarkId, newTab: z.boolean() }),
  /** The right-click menu. */
  z.object({ type: z.literal('menu'), id: bookmarkId }),
  /** A menu of the bar's items from this one on, which didn't fit. */
  z.object({ type: z.literal('more'), from: z.number().int().min(0) }),
  z.object({
    type: z.literal('save'),
    id: bookmarkId,
    /** A link may do without one, and is just its icon then. */
    title: z.string().trim().max(1000),
    parent: bookmarkFolder,
  }),
  z.object({ type: z.literal('remove'), id: bookmarkId }),
  /** Put it on the bar in front of another item, or at the end. */
  z.object({ type: z.literal('place'), id: bookmarkId, before: bookmarkId.nullable() }),
  z.object({ type: z.literal('file'), id: bookmarkId, folder: bookmarkId }),
  /** Done editing: the keyboard goes back to the page. */
  z.object({ type: z.literal('leave') }),
])
export type BookmarkAction = z.infer<typeof BookmarkAction>

/** Opens the little editor under the star. */
export const BookmarkEdit = z.object({
  id: bookmarkId,
  title: z.string(),
  parent: bookmarkFolder,
  /** It was only just added. */
  added: z.boolean(),
  folder: z.boolean(),
  /** Where it can go. */
  folders: z.array(z.object({ id: bookmarkFolder, label: z.string() })),
})
export type BookmarkEdit = z.infer<typeof BookmarkEdit>

export const SuggestRequest = z.object({
  text: z.string().max(2048),
  /** Local answers are instant; search-engine ones need the network, so they are asked for separately. */
  source: z.enum(['local', 'search']),
})
export type SuggestRequest = z.infer<typeof SuggestRequest>

export const Suggestion = z.object({
  kind: z.enum(['tab', 'bookmark', 'history', 'search']),
  title: z.string(),
  /** Empty for search suggestions, where the title is the query. */
  url: z.string(),
  tabId: z.number().int().optional(),
})
export type Suggestion = z.infer<typeof Suggestion>

export const PermissionKind = z.enum(PERMISSION_KINDS)
export type PermissionKind = z.infer<typeof PermissionKind>

export const PermissionPrompt = z.object({
  id: z.number().int(),
  origin: z.string(),
  kinds: z.array(PermissionKind),
})
export type PermissionPrompt = z.infer<typeof PermissionPrompt>

export const PermissionAnswer = z.object({
  id: z.number().int(),
  answer: z.enum(['allow', 'block', 'dismiss']),
})
export type PermissionAnswer = z.infer<typeof PermissionAnswer>

/** What the site-info popover shows for the active tab. */
export const SiteInfo = z.object({
  origin: z.string(),
  permissions: z.array(z.object({ kind: PermissionKind, allow: z.boolean() })),
  /** Ad blocking here; "disabled" means it is off for every site, in the settings. */
  adblock: z.enum(['on', 'off', 'disabled']),
  /** How many cookies it can read. */
  cookies: z.number().int(),
  /** The user's own CSS for it. */
  css: z.string(),
})
export type SiteInfo = z.infer<typeof SiteInfo>

const siteOrigin = z.string().max(2048)
/** What the site popover can do. */
export const SiteAction = z.discriminatedUnion('type', [
  /** `allow: null` forgets the answer, so the site has to ask again. */
  z.object({
    type: z.literal('permission'),
    origin: siteOrigin,
    kind: PermissionKind,
    allow: z.boolean().nullable(),
  }),
  /** Turn ad blocking on or off for the site, and reload. */
  z.object({ type: z.literal('adblock'), origin: siteOrigin, on: z.boolean() }),
  /** Delete its cookies and everything it has stored, and reload. */
  z.object({ type: z.literal('clearData'), origin: siteOrigin }),
  /** Change how it looks; empty for as it was. */
  z.object({ type: z.literal('css'), origin: siteOrigin, css: z.string().max(100_000) }),
  /** Open the page with all of its permissions. */
  z.object({ type: z.literal('settings'), origin: siteOrigin }),
])
export type SiteAction = z.infer<typeof SiteAction>

/** One extension's toolbar button, as it looks for the active tab. */
export const ExtensionButton = z.object({
  id: z.string(),
  title: z.string(),
  /** A data: URL. */
  icon: z.string().nullable(),
  badge: z.string(),
  badgeColor: z.string().nullable(),
})
export type ExtensionButton = z.infer<typeof ExtensionButton>

export const ExtensionClick = z.object({
  id: z.string().regex(/^[a-p]{32}$/),
  button: z.enum(['main', 'menu']),
  /** Right edge of the button, which the popup lines up with. */
  right: z.number().min(0).max(100_000),
})
export type ExtensionClick = z.infer<typeof ExtensionClick>

/** The API the preload exposes to the chrome UI as `window.boogle`. */
export interface BoogleApi {
  navigate(req: NavigateRequest): void
  tabAction(action: TabAction): void
  navAction(action: NavAction): void
  windowControl(action: WindowControl): void
  onLayout(cb: (layout: WindowLayout) => void): () => void
  onTabs(cb: (state: TabsState) => void): () => void
  onFocusOmnibox(cb: () => void): () => void
  /** True while a popover is open: main raises the chrome UI above the page so it can draw over it. */
  setOverlay(open: boolean): void
  menuCommand(command: MenuCommand): void
  onPermissionPrompt(cb: (prompt: PermissionPrompt | null) => void): () => void
  answerPermission(a: PermissionAnswer): void
  getSiteInfo(): Promise<SiteInfo | null>
  /** Small pictures of the pages on screen, for frosted menus. */
  getBackdrop(): Promise<Backdrop[]>
  siteAction(action: SiteAction): void
  suggest(req: SuggestRequest): Promise<Suggestion[]>
  onBookmarks(cb: (bar: BookmarksBar) => void): () => void
  /** The star: bookmark the page if it isn't yet, and open the editor. */
  bookmarkPage(): void
  bookmarkAction(action: BookmarkAction): void
  onBookmarkEdit(cb: (edit: BookmarkEdit) => void): () => void
  onExtensionButtons(cb: (buttons: ExtensionButton[]) => void): () => void
  clickExtension(click: ExtensionClick): void
  onQuestion(cb: (question: Question | null) => void): () => void
  answerQuestion(answer: QuestionAnswer): void
  /** Install the extension whose Web Store page is open. */
  addStoreExtension(): void
  downloadAction(action: DownloadAction): void
  findAction(action: FindAction): void
  onFindResult(cb: (result: FindResult) => void): () => void
  onFindOpen(cb: () => void): () => void
  getHistory(direction: HistoryDirection): Promise<HistoryEntry[]>
  goToHistory(go: HistoryGo): void
  onDownloads(cb: (list: DownloadInfo[]) => void): () => void
  /** The mouse is on its way to the tabs: take pictures of the pages on screen, for their previews. */
  takePictures(): void
  getTabPreview(id: number): Promise<TabPreview | null>
  onLauncher(cb: (items: LauncherItem[]) => void): () => void
  launcherAction(action: LauncherAction): void
  onPresets(cb: (presets: Preset[]) => void): () => void
  presetAction(action: PresetAction): void
  /** Show the presets, or hide them if they show. */
  onPresetsOpen(cb: () => void): () => void
  /** Show the list of downloads. */
  onDownloadsOpen(cb: () => void): () => void
}
