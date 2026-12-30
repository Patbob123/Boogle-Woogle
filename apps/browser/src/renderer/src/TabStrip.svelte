<script lang="ts">
import type { TabInfo } from '@boogle/protocol'
import Icon from './Icon.svelte'
import { duration, grow, shrink, slide } from './motion'
import { ui } from './ui.svelte'

let { tabs, activeId, vertical }: { tabs: TabInfo[]; activeId: number | null; vertical: boolean } =
  $props()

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
let last = { left: 0, top: 0, vertical: false }
$effect(() => {
  const id = activeId
  const tab = strip?.querySelector<HTMLElement>('.active')
  if (!tab || id === null) return
  const { offsetLeft: left, offsetTop: top } = tab
  if (lastId !== null && lastId !== id && last.vertical === vertical) {
    tab
      .querySelector('.pill')
      ?.animate(
        [
          { transform: `translate(${last.left - left}px, ${last.top - top}px)` },
          { transform: 'none' },
        ],
        {
          duration: duration(180),
          easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
        },
      )
  }
  if (vertical && lastId !== id) tab.scrollIntoView({ block: 'nearest' })
  lastId = id
  last = { left, top, vertical }
})

function onAuxClick(e: MouseEvent, t: TabInfo) {
  if (e.button === 1) {
    e.preventDefault()
    act({ type: 'close', id: t.id })
  }
}

function openMenu(e: MouseEvent, tab: TabInfo) {
  e.preventDefault()
  menuAt = {
    tab,
    x: Math.min(e.clientX, window.innerWidth - 170),
    y: Math.min(e.clientY + 6, window.innerHeight - 170),
  }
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

<div class="strip" class:vertical bind:this={strip}>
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
      in:grow={{ vertical, skip: !started }}
      out:shrink={{ vertical }}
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
  <button class="new" aria-label="New tab" onclick={() => act({ type: 'new' })}><Icon name="plus" />{#if vertical}<span>New tab</span>{/if}</button>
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
  /*
   * Tabs are as high as the bar and touch each other; what shows of them is drawn inset (.pill and
   * ::before). So with the mouse against the top of the screen, you are always on one.
   */
  .strip {
    --shape: 6px 2px;
    display: flex;
    align-self: stretch;
    min-width: 0;
    flex: 1;
    /* However many tabs there are, some bar stays free to drag the window by. */
    padding-right: 40px;
  }
  .tab,
  .tile,
  .new {
    position: relative;
    height: 100%;
    border: 0;
    background: none;
    color: var(--text-muted);
    font: inherit;
    cursor: default;
    -webkit-app-region: no-drag;
    transition: color 0.1s;
  }
  .tab {
    display: flex;
    align-items: center;
    gap: 7px;
    flex: 0 1 204px;
    min-width: 48px;
    padding: 0 10px 0 13px;
  }
  .tile {
    width: 32px;
    flex: none;
    display: grid;
    place-items: center;
    padding: 0;
  }
  :is(.tab, .tile, .new)::before {
    content: '';
    position: absolute;
    inset: var(--shape);
    border-radius: var(--radius-pill);
    transition: background 0.1s;
  }
  :is(.tab, .tile, .new):not(.active):hover::before {
    background: var(--surface);
  }
  .active {
    color: var(--text);
  }
  /* A line between two tabs, unless one of them has a shape of its own. */
  .tab + :is(.tab, .new)::after {
    content: '';
    position: absolute;
    top: calc(50% - 7px);
    left: -0.5px;
    width: 1px;
    height: 14px;
    background: color-mix(in srgb, var(--text) 22%, transparent);
    transition: opacity 0.1s;
  }
  .tab:is(.active, :hover) + :is(.tab, .new)::after,
  :is(.tab, .new):is(.active, :hover)::after {
    opacity: 0;
  }
  .pill {
    position: absolute;
    inset: var(--shape);
    border-radius: var(--radius-pill);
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
    width: 32px;
    padding: 0;
    flex: none;
    font-size: 17px;
  }
  /* In Zen Mode's sidebar: pinned tabs as a grid of tiles, the others as rows below it. Rows are as wide
     as the sidebar, so the side edge of the screen is always on one. */
  .vertical {
    --shape: 2px 8px;
    position: relative;
    flex-wrap: wrap;
    align-content: flex-start;
    padding: 0;
    overflow: hidden auto;
    scrollbar-width: none;
  }
  .vertical :is(.tab, .new) {
    flex: 0 0 100%;
    height: 36px;
    box-sizing: border-box;
    padding: 0 14px 0 19px;
  }
  .vertical :is(.tab, .new, .tile)::before,
  .vertical .pill {
    border-radius: 10px;
  }
  .vertical .tile {
    --shape: 3px;
    flex: 1 0 46px;
    max-width: 78px;
    height: 44px;
  }
  .vertical .tile::before {
    background: var(--surface);
  }
  .vertical .tile:first-child {
    margin-left: 5px;
  }
  .vertical .gap {
    flex-basis: 100%;
    height: 8px;
  }
  .vertical .new {
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: inherit;
  }
  .vertical .new > :global(svg) {
    margin: 0;
  }
  .vertical :is(.tab, .new)::after {
    display: none;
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
