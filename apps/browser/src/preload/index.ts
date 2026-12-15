import { type BoogleApi, Channel, type TabState, type WindowLayout } from '@boogle/protocol'
import { contextBridge, ipcRenderer } from 'electron'

// Only the chrome UI gets this preload. It exposes a small typed API and nothing else.
const api: BoogleApi = {
  navigate: (req) => ipcRenderer.send(Channel.navigate, req),
  windowControl: (action) => ipcRenderer.send(Channel.windowControl, action),
  onState: (cb) => {
    const handler = (_e: unknown, state: TabState) => cb(state)
    ipcRenderer.on(Channel.state, handler)
    return () => ipcRenderer.removeListener(Channel.state, handler)
  },
  onLayout: (cb) => {
    const handler = (_e: unknown, layout: WindowLayout) => cb(layout)
    ipcRenderer.on(Channel.layout, handler)
    return () => ipcRenderer.removeListener(Channel.layout, handler)
  },
}

contextBridge.exposeInMainWorld('boogle', api)
