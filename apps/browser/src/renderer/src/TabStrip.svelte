<script lang="ts">
import type { TabInfo } from '@boogle/protocol'
import { ui } from './ui.svelte'

let { tabs, activeId }: { tabs: TabInfo[]; activeId: number | null } = $props()

let menuAt = $state<{ tab: TabInfo; x: number; y: number } | null>(null)
const menu = $derived(ui.popover === 'tabmenu' ? menuAt : null)
let dragId = $state<number | null>(null)

const pinned = $derived(tabs.filter((t) => t.pinned))
const normal = $derived(tabs.filter((t) => !t.pinned))

const act = window.boogle.tabAction

function onAuxClick(e: MouseEvent, t: TabInfo) {
  if (e.button === 1) {
    e.preventDefault()
    act({ type: 'close', id: t.id })
  }
}

function openMenu(e: MouseEvent, tab: TabInfo) {
  e.preventDefault()
  menuAt = { tab, x: Math.min(e.clientX, window.innerWidth - 170), y: e.clientY + 6 }
  ui.popover = 'tabmenu'
}

function drop(target: TabInfo) {
  if (dragId !== null && dragId !== target.id) {
    act({ type: 'move', id: dragId, index: tabs.findIndex((t) => t.id === target.id) })
  }
  dragId = null
}

function item(fn: () => void) {
  fn()
  ui.popover = null
}
</script>


{#snippet face(t: TabInfo)}
  {#if t.loading}
    <span class="spinner"></span>
  {:else if t.favicon}
    <img src={t.favicon} alt="" width="14" height="14" draggable="false" />
  {:else}
    <span class="globe"></span>
  {/if}
{/snippet}

<div class="strip">
  {#each pinned as t (t.id)}
    <button
      class="tile"
      class:active={t.id === activeId}
      class:asleep={t.asleep}
      title={t.title}
      draggable="true"
      ondragstart={() => (dragId = t.id)}
      ondragover={(e) => e.preventDefault()}
      ondrop={() => drop(t)}
      onclick={() => act({ type: 'activate', id: t.id })}
      onauxclick={(e) => onAuxClick(e, t)}
      oncontextmenu={(e) => openMenu(e, t)}
    >
      {@render face(t)}
    </button>
  {/each}
  {#if pinned.length}<span class="gap"></span>{/if}
  {#each normal as t (t.id)}
    <div
      class="tab"
      class:active={t.id === activeId}
      class:asleep={t.asleep}
      role="tab"
      tabindex="-1"
      aria-selected={t.id === activeId}
      title={t.title || t.url}
      draggable="true"
      ondragstart={() => (dragId = t.id)}
      ondragover={(e) => e.preventDefault()}
      ondrop={() => drop(t)}
      onmousedown={(e) => e.button === 0 && act({ type: 'activate', id: t.id })}
      onauxclick={(e) => onAuxClick(e, t)}
      oncontextmenu={(e) => openMenu(e, t)}
    >
      {@render face(t)}
      <span class="title">{t.title || (t.url ? t.url : 'New tab')}</span>
      {#if t.audible || t.muted}
        <button
          class="icon"
          aria-label={t.muted ? 'Unmute tab' : 'Mute tab'}
          onmousedown={(e) => e.stopPropagation()}
          onclick={() => act({ type: 'mute', id: t.id, muted: !t.muted })}
        >{t.muted ? '🔇' : '🔊'}</button>
      {/if}
      <button
        class="icon close"
        aria-label="Close tab"
        onmousedown={(e) => e.stopPropagation()}
        onclick={() => act({ type: 'close', id: t.id })}
      >×</button>
    </div>
  {/each}
  <button class="new" aria-label="New tab" onclick={() => act({ type: 'new' })}>+</button>
</div>

{#if menu}
  {@const m = menu}
  <div class="menu" style:left="{m.x}px" style:top="{m.y}px" role="menu">
    <button role="menuitem" onclick={() => item(() => act({ type: 'pin', id: m.tab.id, pinned: !m.tab.pinned }))}>{m.tab.pinned ? 'Unpin tab' : 'Pin tab'}</button>
    <button role="menuitem" onclick={() => item(() => act({ type: 'duplicate', id: m.tab.id }))}>Duplicate</button>
    <button role="menuitem" onclick={() => item(() => act({ type: 'mute', id: m.tab.id, muted: !m.tab.muted }))}>{m.tab.muted ? 'Unmute tab' : 'Mute tab'}</button>
    <button role="menuitem" onclick={() => item(() => act({ type: 'closeOthers', id: m.tab.id }))}>Close other tabs</button>
    <button role="menuitem" onclick={() => item(() => act({ type: 'close', id: m.tab.id }))}>Close</button>
  </div>
{/if}

<style>
  .strip {
    display: flex;
    align-items: center;
    gap: 4px;
    min-width: 0;
    flex: 1;
    /* However many tabs there are, some bar stays free to drag the window by. */
    padding-right: 40px;
  }
  .tab,
  .tile,
  .new {
    height: 28px;
    border: 0;
    border-radius: var(--radius-pill);
    background: none;
    color: var(--text-muted);
    font: inherit;
    cursor: default;
    -webkit-app-region: no-drag;
    transition: background 0.1s, color 0.1s;
  }
  .tab {
    display: flex;
    align-items: center;
    gap: 7px;
    flex: 0 1 200px;
    min-width: 44px;
    padding: 0 8px 0 11px;
  }
  .tile {
    width: 28px;
    flex: none;
    display: grid;
    place-items: center;
    padding: 0;
  }
  .tab:hover,
  .tile:hover,
  .new:hover {
    background: var(--surface);
  }
  .tab.active,
  .tile.active {
    background: var(--surface-hover);
    color: var(--text);
  }
  .asleep > :is(img, .globe, .title) {
    opacity: 0.55;
  }
  .gap {
    width: 6px;
    flex: none;
  }
  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  img {
    flex: none;
    border-radius: 3px;
  }
  .globe,
  .spinner {
    flex: none;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    box-sizing: border-box;
  }
  .globe {
    border: 1.5px solid var(--text-muted);
    opacity: 0.6;
  }
  .spinner {
    border: 2px solid var(--border);
    border-top-color: var(--accent);
    animation: spin 0.7s linear infinite;
  }
  @keyframes spin {
    to { transform: rotate(360deg); }
  }
  .icon {
    flex: none;
    width: 18px;
    height: 18px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: none;
    color: inherit;
    font-size: 11px;
    line-height: 18px;
  }
  .icon:hover {
    background: var(--surface-hover);
  }
  .close {
    display: none;
    font-size: 15px;
  }
  .tab:hover .close,
  .tab.active .close {
    display: block;
  }
  .new {
    width: 28px;
    flex: none;
    font-size: 17px;
  }
  .menu {
    position: fixed;
    z-index: 10;
    min-width: 160px;
    padding: 5px;
    border: 1px solid var(--border);
    border-radius: var(--radius-card);
    background: var(--tint-solid);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
    -webkit-app-region: no-drag;
  }
  .menu button {
    display: block;
    width: 100%;
    padding: 6px 10px;
    border: 0;
    border-radius: 8px;
    background: none;
    color: var(--text);
    font: inherit;
    text-align: left;
  }
  .menu button:hover {
    background: var(--surface-hover);
  }
</style>
