import { z } from 'zod'

/** Channel names for chrome UI <-> main process IPC. The only place they are defined. */
export const Channel = {
  navigate: 'tab:navigate',
  state: 'tab:state',
  windowControl: 'window:control',
  layout: 'window:layout',
} as const

export const NavigateRequest = z.object({
  url: z.string().min(1).max(8192),
})
export type NavigateRequest = z.infer<typeof NavigateRequest>

export const WindowControl = z.enum(['minimize', 'maximize', 'close'])
export type WindowControl = z.infer<typeof WindowControl>

/** Pushed to the chrome UI when the window changes (fullscreen drops the inset and radius). */
export const WindowLayout = z.object({ fullscreen: z.boolean(), maximized: z.boolean() })
export type WindowLayout = z.infer<typeof WindowLayout>

export const TabState = z.object({
  url: z.string(),
  title: z.string(),
  loading: z.boolean(),
  canGoBack: z.boolean(),
  canGoForward: z.boolean(),
})
export type TabState = z.infer<typeof TabState>

/** The API the preload exposes to the chrome UI as `window.boogle`. */
export interface BoogleApi {
  navigate(req: NavigateRequest): void
  windowControl(action: WindowControl): void
  onLayout(cb: (layout: WindowLayout) => void): () => void
  onState(cb: (state: TabState) => void): () => void
}
