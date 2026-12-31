<script lang="ts">
import type { MenuCommand } from '@boogle/protocol'
import { frost } from './frost'
import Icon, { type IconName } from './Icon.svelte'
import { pop } from './motion'
import { ui } from './ui.svelte'

let {
  zoom,
  bookmarksBar,
  updateReady,
  compact,
  zen,
}: {
  zoom: number
  bookmarksBar: boolean
  updateReady: boolean
  compact: boolean
  zen: boolean
} = $props()

type Item = { icon: IconName; label: string; keys?: string; run: MenuCommand; on?: boolean }
const groups = $derived<Item[][]>([
  [
    { icon: 'newTab', label: 'New tab', keys: 'Ctrl+T', run: 'newTab' },
    { icon: 'newWindow', label: 'New window', keys: 'Ctrl+N', run: 'newWindow' },
    { icon: 'private', label: 'New private window', keys: 'Ctrl+Shift+N', run: 'newPrivateWindow' },
  ],
  [
    { icon: 'history', label: 'History', keys: 'Ctrl+H', run: 'history' },
    { icon: 'bookmarks', label: 'Bookmarks', keys: 'Ctrl+Shift+O', run: 'bookmarks' },
    { icon: 'presets', label: 'Presets', keys: 'Ctrl+Alt+P', run: 'presets' },
    { icon: 'download', label: 'Downloads', keys: 'Ctrl+J', run: 'downloads' },
    { icon: 'extension', label: 'Extensions', run: 'extensions' },
    { icon: 'trash', label: 'Delete browsing data…', keys: 'Ctrl+Shift+Del', run: 'privacy' },
    { icon: 'fire', label: 'Burn everything…', keys: 'Ctrl+Alt+B', run: 'burn' },
  ],
  [
    { icon: 'print', label: 'Print…', keys: 'Ctrl+P', run: 'print' },
    { icon: 'savePage', label: 'Save page as PDF…', run: 'savePdf' },
    { icon: 'crop', label: 'Take a picture', keys: 'Ctrl+Shift+S', run: 'screenshot' },
    { icon: 'find', label: 'Find in page', keys: 'Ctrl+F', run: 'find' },
    { icon: 'reader', label: 'Reader mode', keys: 'Ctrl+Alt+R', run: 'reader' },
    { icon: 'pip', label: 'Picture in picture', keys: 'Ctrl+Shift+P', run: 'pip' },
  ],
  [
    {
      icon: 'bookmarksBar',
      label: `${bookmarksBar ? 'Hide' : 'Show'} bookmarks bar`,
      keys: 'Ctrl+Shift+B',
      run: 'bookmarksBar',
    },
    { icon: 'compact', label: 'Compact mode', keys: 'Ctrl+Alt+C', run: 'compact', on: compact },
    { icon: 'zen', label: 'Zen Mode', keys: 'Ctrl+Alt+Z', run: 'zen', on: zen },
    { icon: 'split', label: 'Split view', keys: 'Ctrl+Alt+S', run: 'split' },
  ],
  [
    { icon: 'settings', label: 'Settings', keys: 'Ctrl+,', run: 'settings' },
    { icon: 'close', label: 'Exit', run: 'quit' },
  ],
])

const run = window.boogle.menuCommand

/** Take the keyboard when it opens, and give it to the next or previous item with the arrows. */
function keyboard(menu: HTMLElement) {
  menu.focus()
  const move = (e: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key]
    if (!step) return
    e.preventDefault()
    const items = [...menu.querySelectorAll<HTMLElement>('button')]
    const at = items.indexOf(document.activeElement as HTMLElement)
    const next = at < 0 ? (step > 0 ? 0 : -1) : (at + step) % items.length
    items.at(next)?.focus()
  }
  menu.addEventListener('keydown', move)
  return { destroy: () => menu.removeEventListener('keydown', move) }
}
</script>

{#snippet line(item: Item)}
  <button class="item" class:on={item.on} role={item.on === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={item.on} onclick={() => run(item.run)}>
    <Icon name={item.icon} /><span>{item.label}</span>{#if item.on}<small>On</small>{/if}{#if item.keys}<kbd>{item.keys}</kbd>{/if}
  </button>
{/snippet}

{#if ui.popover === 'menu'}
  <div class="menu" role="menu" aria-label="Boogle menu" tabindex="-1" use:keyboard use:frost in:pop>
    {#if updateReady}
      <button class="item update" role="menuitem" onclick={() => run('about')}><Icon name="rocket" /><span>Security update available</span></button>
      <hr />
    {/if}
    {#each groups as group, i (i)}
      {#if i}<hr />{/if}
      {#if i === 2}
        <!-- Zooming leaves the menu open: it often takes more than one press. -->
        <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
        <div class="zoom" onclick={(e) => e.stopPropagation()}>
          <Icon name="zoom" /><span>Zoom</span>
          <button aria-label="Zoom out" onclick={() => run('zoomOut')}><Icon name="minus" /></button>
          <button class="level" title="Back to 100%" onclick={() => run('zoomReset')}>{zoom}%</button>
          <button aria-label="Zoom in" onclick={() => run('zoomIn')}><Icon name="plus" /></button>
          <button aria-label="Full screen" title="Full screen (F11)" onclick={() => {
            ui.popover = null
            run('fullscreen')
          }}><Icon name="fullscreen" /></button>
        </div>
        <hr />
      {/if}
      {#each group as item (item.run)}{@render line(item)}{/each}
    {/each}
  </div>
{/if}

<style>
  .on > :global(svg),
  .on small {
    color: var(--accent);
  }
  .on small {
    font-size: 11px;
    font-weight: 600;
  }
  .menu {
    position: fixed;
    top: var(--pop-top, 72px);
    right: var(--pop-right, 12px);
    bottom: var(--pop-bottom, auto);
    left: var(--pop-left, auto);
    z-index: 10;
    /* Fonts differ in width, and a label that wraps doesn't fit its row. */
    width: max-content;
    min-width: 310px;
    max-width: calc(100vw - 24px);
    max-height: calc(100vh - 84px);
    box-sizing: border-box;
    overflow: auto;
    padding: 6px;
    border: 1px solid var(--border);
    border-radius: var(--radius-card);
    background-color: var(--tint-solid);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
    outline: none;
    transform-origin: var(--pop-origin, calc(100% - 14px) 0);
  }
  hr {
    margin: 5px 6px;
    border: 0;
    border-top: 1px solid var(--border);
  }
  button {
    border: 0;
    border-radius: 8px;
    background: none;
    color: var(--text);
    font: inherit;
  }
  button:is(:hover, :focus-visible) {
    background: var(--surface-hover);
    outline: none;
  }
  .item,
  .zoom {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    height: 29px;
    box-sizing: border-box;
    padding: 0 10px;
    text-align: left;
  }
  span {
    flex: 1;
  }
  span,
  kbd {
    white-space: nowrap;
  }
  .item :global(svg),
  .zoom > :global(svg) {
    margin: 0;
    opacity: 0.75;
  }
  kbd {
    color: var(--text-muted);
    font: inherit;
    font-size: 11px;
  }
  .update {
    color: var(--accent);
  }
  .zoom {
    padding-right: 4px;
    gap: 4px;
  }
  .zoom span {
    padding-left: 8px;
  }
  .zoom button {
    min-width: 28px;
    height: 25px;
    padding: 0 4px;
  }
  .zoom .level {
    min-width: 46px;
    font-variant-numeric: tabular-nums;
  }
</style>
