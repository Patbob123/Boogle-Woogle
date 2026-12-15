<script lang="ts">
import type { TabState, WindowLayout } from '@boogle/protocol'

let tab = $state<TabState>({
  url: '',
  title: '',
  loading: false,
  canGoBack: false,
  canGoForward: false,
})
let layout = $state<WindowLayout>({ fullscreen: false, maximized: false })
let draft = $state('')
let editing = $state(false)

$effect(() => {
  const offState = window.boogle.onState((s) => {
    tab = s
  })
  const offLayout = window.boogle.onLayout((l) => {
    layout = l
  })
  return () => {
    offState()
    offLayout()
  }
})

const shown = $derived(editing ? draft : tab.url)

function submit(e: SubmitEvent) {
  e.preventDefault()
  if (draft.trim()) window.boogle.navigate({ url: draft })
  editing = false
  ;(document.activeElement as HTMLElement | null)?.blur()
}
</script>

<div class="frame" class:fullscreen={layout.fullscreen} class:maximized={layout.maximized}>
  <header class="top">
    <div class="controls">
      <button class="dot close" aria-label="Close" onclick={() => window.boogle.windowControl('close')}></button>
      <button class="dot min" aria-label="Minimize" onclick={() => window.boogle.windowControl('minimize')}></button>
      <button class="dot max" aria-label="Maximize" onclick={() => window.boogle.windowControl('maximize')}></button>
    </div>
    <div class="tabs">
      <div class="tab active" title={tab.title}>
        <span class="tab-title">{tab.title || 'New tab'}</span>
      </div>
    </div>
  </header>
  <div class="toolbar">
    <form class="omnibox" onsubmit={submit}>
      <input
        type="text"
        spellcheck="false"
        autocomplete="off"
        placeholder="Search or enter address"
        value={shown}
        oninput={(e) => {
          draft = e.currentTarget.value
        }}
        onfocus={(e) => {
          draft = tab.url
          editing = true
          e.currentTarget.select()
        }}
        onblur={() => {
          editing = false
        }}
      />
    </form>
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
  .controls,
  .tabs,
  .omnibox {
    -webkit-app-region: no-drag;
  }
  .controls {
    display: flex;
    gap: 8px;
  }
  .dot {
    width: 12px;
    height: 12px;
    border-radius: var(--radius-pill);
    border: 0;
    padding: 0;
    background: var(--surface-hover);
    cursor: pointer;
  }
  .dot.close:hover {
    background: #ff5f57;
  }
  .dot.min:hover {
    background: #febc2e;
  }
  .dot.max:hover {
    background: #28c840;
  }
  .tabs {
    display: flex;
    gap: 6px;
    min-width: 0;
  }
  .tab {
    height: 28px;
    max-width: 220px;
    padding: 0 14px;
    display: flex;
    align-items: center;
    border-radius: var(--radius-pill);
    color: var(--text-muted);
  }
  .tab.active {
    background: var(--surface-hover);
    color: var(--text);
  }
  .tab-title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .toolbar {
    height: 36px;
    display: flex;
    justify-content: center;
    align-items: center;
    padding: 0 12px;
  }
  .omnibox {
    width: min(640px, 100%);
  }
  .omnibox input {
    width: 100%;
    box-sizing: border-box;
    height: 28px;
    padding: 0 16px;
    border: 1px solid var(--border);
    border-radius: var(--radius-pill);
    background: var(--surface);
    color: var(--text);
    font: inherit;
    outline: none;
    user-select: text;
    transition: border-color 0.12s;
  }
  .omnibox input:focus {
    border-color: var(--accent);
  }
</style>
