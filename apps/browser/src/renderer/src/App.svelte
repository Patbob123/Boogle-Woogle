<script lang="ts">
import type { TabsState, WindowLayout } from '@boogle/protocol'
import Omnibox from './Omnibox.svelte'
import TabStrip from './TabStrip.svelte'

let tabsState = $state<TabsState>({
  tabs: [],
  activeId: null,
  canGoBack: false,
  canGoForward: false,
})
let layout = $state<WindowLayout>({ fullscreen: false, maximized: false })
let omnibox = $state<{ focus(): void }>()

const active = $derived(tabsState.tabs.find((t) => t.id === tabsState.activeId))

$effect(() => {
  const offs = [
    window.boogle.onTabs((s) => (tabsState = s)),
    window.boogle.onLayout((l) => (layout = l)),
    window.boogle.onFocusOmnibox(() => omnibox?.focus()),
  ]
  return () => {
    for (const off of offs) off()
  }
})

const nav = window.boogle.navAction
</script>

<div class="frame" class:fullscreen={layout.fullscreen} class:maximized={layout.maximized}>
  <header class="top">
    <div class="controls">
      <button class="dot close" aria-label="Close window" onclick={() => window.boogle.windowControl('close')}></button>
      <button class="dot min" aria-label="Minimize" onclick={() => window.boogle.windowControl('minimize')}></button>
      <button class="dot max" aria-label="Maximize" onclick={() => window.boogle.windowControl('maximize')}></button>
    </div>
    <TabStrip tabs={tabsState.tabs} activeId={tabsState.activeId} />
  </header>
  <div class="toolbar">
    <div class="nav">
      <button aria-label="Back" disabled={!tabsState.canGoBack} onclick={() => nav('back')}>‹</button>
      <button aria-label="Forward" disabled={!tabsState.canGoForward} onclick={() => nav('forward')}>›</button>
      <button aria-label={active?.loading ? 'Stop' : 'Reload'} onclick={() => nav(active?.loading ? 'stop' : 'reload')}>{active?.loading ? '✕' : '⟳'}</button>
    </div>
    <Omnibox bind:this={omnibox} url={active?.url ?? ''} loading={active?.loading ?? false} />
    <div class="nav spacer"></div>
  </div>
</div>

<style>
  .frame {
    position: fixed;
    inset: 0;
    background: var(--tint);
    border-radius: 14px;
    border: 1px solid var(--border);
    box-sizing: border-box;
  }
  .frame.fullscreen {
    display: none;
  }
  .frame.maximized {
    border-radius: 0;
    border: 0;
  }
  .top {
    height: 40px;
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 0 12px;
    -webkit-app-region: drag;
  }
  .controls {
    display: flex;
    gap: 8px;
    -webkit-app-region: no-drag;
  }
  .dot {
    width: 12px;
    height: 12px;
    border-radius: var(--radius-pill);
    border: 0;
    padding: 0;
    background: var(--surface-hover);
  }
  .dot.close:hover { background: #ff5f57; }
  .dot.min:hover { background: #febc2e; }
  .dot.max:hover { background: #28c840; }
  .toolbar {
    height: 36px;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 0 12px;
  }
  .nav {
    display: flex;
    gap: 2px;
    width: 96px;
  }
  .nav button {
    width: 28px;
    height: 28px;
    padding: 0;
    border: 0;
    border-radius: var(--radius-pill);
    background: none;
    color: var(--text);
    font-size: 17px;
    line-height: 1;
  }
  .nav button:hover:not(:disabled) { background: var(--surface-hover); }
  .nav button:disabled { color: var(--text-muted); opacity: 0.4; }
  .toolbar :global(.omnibox) { margin: 0 auto; }
</style>
