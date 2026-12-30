/**
 * What the chrome UI and its preload need while running. Nothing here may import zod: they would load all
 * of it with every window, and it is several times their own size.
 */

/** Channel names for chrome UI <-> main process IPC. The only place they are defined. */
export const Channel = {
  navigate: 'tab:navigate',
  tabsState: 'tabs:state',
  tabAction: 'tabs:action',
  navAction: 'nav:action',
  focusOmnibox: 'ui:focus-omnibox',
  overlay: 'ui:overlay',
  downloadsState: 'downloads:state',
  downloadAction: 'downloads:action',
  findAction: 'find:action',
  findResult: 'find:result',
  findOpen: 'find:open',
  historyList: 'nav:history',
  historyGo: 'nav:history-go',
  windowControl: 'window:control',
  layout: 'window:layout',
  menuCommand: 'ui:menu-command',
  downloadsOpen: 'downloads:open',
  bookmarksState: 'bookmarks:state',
  bookmarkPage: 'bookmarks:page',
  bookmarkAction: 'bookmarks:action',
  bookmarkEdit: 'bookmarks:edit',
  suggest: 'omnibox:suggest',
  permissionPrompt: 'permission:prompt',
  permissionAnswer: 'permission:answer',
  siteInfo: 'site:info',
  backdrop: 'ui:backdrop',
  siteAction: 'site:action',
  extensionButtons: 'extensions:buttons',
  extensionClick: 'extensions:click',
  storeAdd: 'extensions:store-add',
  question: 'ui:question',
  questionAnswer: 'ui:question-answer',
  tabPreview: 'tabs:preview',
  tabPictures: 'tabs:pictures',
  launcherState: 'launcher:state',
  launcherAction: 'launcher:action',
  cleanerOpen: 'cleaner:open',
  cleanerInfo: 'cleaner:info',
  cleanerRun: 'cleaner:run',
  cleanerSleep: 'cleaner:sleep',
} as const

export const GROUP_COLOURS = [
  'pink',
  'purple',
  'blue',
  'cyan',
  'green',
  'yellow',
  'orange',
  'red',
] as const

export const PERMISSION_KINDS = [
  'camera',
  'microphone',
  'geolocation',
  'notifications',
  'clipboard',
  'fullscreen',
] as const
