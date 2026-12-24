<script lang="ts">
import type { TabInfo } from '@boogle/protocol'
import Icon from './Icon.svelte'
import { duration, grow, shrink, slide } from './motion'
import { ui } from './ui.svelte'

let { tabs, activeId }: { tabs: TabInfo[]; activeId: number | null } = $props()

let menuAt = $state<{ tab: TabInfo; x: number; y: number } | null>(null)
const menu = $derived(ui.popover === 'tabmenu' ? menuAt : null)
let dragId = $state<number | null>(null)

const pinned = $derived(tabs.filter((t) => t.pinned))
const normal = $derived(tabs.filter((t) => !t.pinned))

const act = window.boogle.tabAction

// The tabs a window starts with are simply there; only later ones animate.
let started = $state(false)
$effect(() => {
  if (tabs.length) started = true
})

// The highlight glides from the tab that was active to the one that is now.
let strip = $state<HTMLElement>()
let lastId: number | null = null
let lastLeft = 0
$effect(() => {
  const id = activeId
  const tab = strip?.querySelector<HTMLElement>('.active')
  if (!tab || id === null) return
  const left = tab.offsetLeft
  if (lastId !== null && lastId !== id) {
    tab
      .querySelector('.pill')
      ?.animate([{ transform: `translateX(${lastLeft - left}px)` }, { transform: 'none' }], {
        duration: duration(180),
        easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
      })
  }
  lastId = id
  lastLeft = left
})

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
  <span class="face" class:loading={t.loading}>
    {#if t.favicon}
      <img src={t.favicon} alt="" draggable="false" />
    {:else if !t.loading}
      <Icon name={/^https?:/.test(t.url) ? 'globe' : 'sun'} size={15} />
    {/if}
  </span>
{/snippet}

<div class="strip" bind:this={strip}>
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
      {#if t.id === activeId}<span class="pill"></span>{/if}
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
      in:grow={{ skip: !started }}
      out:shrink
      animate:slide
      draggable="true"
      ondragstart={() => (dragId = t.id)}
      ondragover={(e) => e.preventDefault()}
      ondrop={() => drop(t)}
      onmousedown={(e) => e.button === 0 && act({ type: 'activate', id: t.id })}
      onauxclick={(e) => onAuxClick(e, t)}
      oncontextmenu={(e) => openMenu(e, t)}
    >
      {#if t.id === activeId}<span class="pill"></span>{/if}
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
      ><Icon name="close" size={12} /></button>
    </div>
  {/each}
  <button class="new" aria-label="New tab" onclick={() => act({ type: 'new' })}><Icon name="plus" /></button>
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
  .tab,
  .tile {
    position: relative;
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
    background: none;
    color: var(--text);
  }
  .pill {
    position: absolute;
    inset: 0;
    border-radius: inherit;
    background: var(--surface-active);
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.18);
  }
  .tab > :not(.pill),
  .tile > :not(.pill) {
    position: relative;
  }
  .asleep > :is(.face, .title) {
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
  .face {
    flex: none;
    display: grid;
    place-items: center;
    width: 16px;
    height: 16px;
  }
  img {
    width: 16px;
    height: 16px;
    border-radius: 4px;
    object-fit: contain;
    transition: transform 0.15s;
  }
  /* While loading, a ring turns around the icon, or on its own until there is one. */
  .loading img {
    transform: scale(0.65);
    border-radius: 50%;
  }
  .loading::after {
    content: '';
    position: absolute;
    inset: -1px;
    border: 1.5px solid var(--border);
    border-top-color: var(--accent);
    border-radius: 50%;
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
