/// <reference types="svelte" />
/// <reference types="vite/client" />
import type { BoogleApi } from '@boogle/protocol'

declare global {
  interface Window {
    boogle: BoogleApi
  }
}
