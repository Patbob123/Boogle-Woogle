import {
  type BoogleApi,
  type BookmarkEdit,
  type BookmarksBar,
  Channel,
  type DownloadInfo,
  type ExtensionButton,
  type FindResult,
  type LauncherItem,
  type PermissionPrompt,
  type Question,
  type TabsState,
  type WindowLayout,
} from '@boogle/protocol'
import { contextBridge, ipcRenderer } from 'electron'

/** Subscribe to a main -> chrome channel; returns the unsubscribe function. */
function listen<T>(channel: string, cb: (value: T) => void): () => void {
  const handler = (_e: unknown, value: T) => cb(value)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

// Only the chrome UI gets this preload. It exposes a small typed API and nothing else.
const api: BoogleApi = {
  navigate: (req) => ipcRenderer.send(Channel.navigate, req),
  tabAction: (action) => ipcRenderer.send(Channel.tabAction, action),
  navAction: (action) => ipcRenderer.send(Channel.navAction, action),
  windowControl: (action) => ipcRenderer.send(Channel.windowControl, action),
  onTabs: (cb) => listen<TabsState>(Channel.tabsState, cb),
  onLayout: (cb) => listen<WindowLayout>(Channel.layout, cb),
  setOverlay: (open) => ipcRenderer.send(Channel.overlay, open),
  menuCommand: (command) => ipcRenderer.send(Channel.menuCommand, command),
  onBookmarks: (cb) => listen<BookmarksBar>(Channel.bookmarksState, cb),
  bookmarkPage: () => ipcRenderer.send(Channel.bookmarkPage),
  bookmarkAction: (action) => ipcRenderer.send(Channel.bookmarkAction, action),
  onBookmarkEdit: (cb) => listen<BookmarkEdit>(Channel.bookmarkEdit, cb),
  suggest: (req) => ipcRenderer.invoke(Channel.suggest, req),
  onPermissionPrompt: (cb) => listen<PermissionPrompt | null>(Channel.permissionPrompt, cb),
  answerPermission: (a) => ipcRenderer.send(Channel.permissionAnswer, a),
  getBackdrop: () => ipcRenderer.invoke(Channel.backdrop),
  getSiteInfo: () => ipcRenderer.invoke(Channel.siteInfo),
  siteAction: (action) => ipcRenderer.send(Channel.siteAction, action),
  onExtensionButtons: (cb) => listen<ExtensionButton[]>(Channel.extensionButtons, cb),
  clickExtension: (click) => ipcRenderer.send(Channel.extensionClick, click),
  onQuestion: (cb) => listen<Question | null>(Channel.question, cb),
  answerQuestion: (a) => ipcRenderer.send(Channel.questionAnswer, a),
  addStoreExtension: () => ipcRenderer.send(Channel.storeAdd),
  downloadAction: (action) => ipcRenderer.send(Channel.downloadAction, action),
  findAction: (action) => ipcRenderer.send(Channel.findAction, action),
  onFindResult: (cb) => listen<FindResult>(Channel.findResult, cb),
  onFindOpen: (cb) => listen<void>(Channel.findOpen, () => cb()),
  getHistory: (direction) => ipcRenderer.invoke(Channel.historyList, direction),
  goToHistory: (go) => ipcRenderer.send(Channel.historyGo, go),
  onDownloads: (cb) => listen<DownloadInfo[]>(Channel.downloadsState, cb),
  onDownloadsOpen: (cb) => listen<void>(Channel.downloadsOpen, () => cb()),
  takePictures: () => ipcRenderer.send(Channel.tabPictures),
  getTabPreview: (id) => ipcRenderer.invoke(Channel.tabPreview, id),
  onLauncher: (cb) => listen<LauncherItem[]>(Channel.launcherState, cb),
  launcherAction: (action) => ipcRenderer.send(Channel.launcherAction, action),
  onCleanerOpen: (cb) => listen<void>(Channel.cleanerOpen, () => cb()),
  getCleanerInfo: () => ipcRenderer.invoke(Channel.cleanerInfo),
  clean: (level) => ipcRenderer.invoke(Channel.cleanerRun, level),
  sleepTabs: () => ipcRenderer.invoke(Channel.cleanerSleep),
  onFocusOmnibox: (cb) => listen<void>(Channel.focusOmnibox, () => cb()),
}

contextBridge.exposeInMainWorld('boogle', api)
