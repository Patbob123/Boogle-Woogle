<script lang="ts">
import type { BookmarksBar } from '@boogle/protocol'
import Icon from './Icon.svelte'
import { ui } from './ui.svelte'

type Item = BookmarksBar['items'][number]
let { items }: { items: Item[] } = $props()

const act = window.boogle.bookmarkAction

// What doesn't fit wraps onto a second line, which is cut off; those go in the » menu.
let list = $state<HTMLElement>()
let width = $state(0)
let fit = $state(Infinity)
$effect(() => {
  void items
  void width
  const at = [...(list?.children ?? [])].findIndex((e) => (e as HTMLElement).offsetTop > 12)
  fit = at < 0 ? Infinity : at
})

let dragged = $state<number | null>(null)
let target = $state<{ id: number; into: boolean } | null>(null)

/** The middle of a folder takes the bookmark in; anywhere else moves it there. */
function over(e: DragEvent, b: Item) {
  if (dragged === null) return
  e.preventDefault()
  const box = (e.currentTarget as HTMLElement).getBoundingClientRect()
  const x = (e.clientX - box.left) / box.width
  target = { id: b.id, into: b.url === null && b.id !== dragged && x > 0.25 && x < 0.75 }
}
function drop(b: Item) {
  const id = dragged
  const into = target?.into
  dragged = target = null
  if (id === null || id === b.id) return
  if (into) act({ type: 'file', id, folder: b.id })
  else {
    // It takes the other one's place, so on the way right it goes behind it.
    const from = items.findIndex((x) => x.id === id)
    const to = items.findIndex((x) => x.id === b.id)
    act({ type: 'place', id, before: from < to ? (items[to + 1]?.id ?? null) : b.id })
  }
}
</script>

<div class="bookmarks">
  <div class="list" bind:this={list} bind:clientWidth={width}>
    {#each items as b, i (b.id)}
      <button
        class:into={target?.id === b.id && target.into}
        class:onto={target?.id === b.id && !target.into && dragged !== b.id}
        title={[b.title, b.url].filter(Boolean).join('\n')}
        aria-label={b.title || b.url}
        inert={i >= fit}
        draggable="true"
        ondragstart={() => (dragged = ui.dragBookmark = b.id)}
        ondragend={() => (dragged = target = ui.dragBookmark = null)}
        ondragover={(e) => over(e, b)}
        ondragleave={() => (target = null)}
        ondrop={() => drop(b)}
        onclick={(e) => act({ type: 'open', id: b.id, newTab: e.ctrlKey })}
        onmousedown={(e) => e.button === 1 && e.preventDefault()}
        onauxclick={(e) => e.button === 1 && b.url && act({ type: 'open', id: b.id, newTab: true })}
        oncontextmenu={(e) => {
          e.preventDefault()
          act({ type: 'menu', id: b.id })
        }}
      >
        {#if b.icon}<img src={b.icon} alt="" draggable="false" />{:else}<Icon name={b.url ? 'globe' : 'folder'} size={14} />{/if}
        {#if b.title}<span class="name">{b.title}</span>{/if}
      </button>
    {:else}
      <span class="hint">Press Ctrl+D to keep a page here</span>
    {/each}
  </div>
  {#if fit < items.length}
    <button aria-label="More bookmarks" title="More bookmarks" onclick={() => act({ type: 'more', from: fit })}><Icon name="more" size={14} /></button>
  {/if}
</div>

<style>
  .bookmarks {
    height: 30px;
    display: flex;
    gap: 2px;
    padding: 0 12px;
    -webkit-app-region: drag;
  }
  .list {
    position: relative;
    flex: 1;
    min-width: 0;
    height: 28px;
    display: flex;
    flex-wrap: wrap;
    align-content: flex-start;
    gap: 6px 2px;
    overflow: hidden;
  }
  .hint {
    padding: 4px 10px;
    color: var(--text-muted);
    font-size: 12px;
  }
  button {
    flex: none;
    display: flex;
    align-items: center;
    gap: 6px;
    max-width: 170px;
    height: 24px;
    padding: 0 9px;
    border: 0;
    border-radius: var(--radius-pill);
    background: none;
    color: var(--text);
    font: inherit;
    font-size: 12px;
    -webkit-app-region: no-drag;
  }
  button > :global(svg) {
    margin: 0;
    color: var(--text-muted);
  }
  button:hover {
    background: var(--surface-hover);
  }
  .into {
    background: var(--surface-active);
    box-shadow: inset 0 0 0 1px var(--accent);
  }
  .onto {
    background: var(--surface-active);
  }
  img {
    flex: none;
    width: 14px;
    height: 14px;
    border-radius: 3px;
    object-fit: contain;
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
