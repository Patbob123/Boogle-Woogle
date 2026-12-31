<script lang="ts">
import type { BookmarksBar, LauncherItem, Suggestion, TabInfo } from '@boogle/protocol'
import { frost } from './frost'
import Icon from './Icon.svelte'
import { pop } from './motion'
import { hostOf } from './site'
import { ui } from './ui.svelte'

let {
  items,
  tabs,
  bookmarks,
  active,
}: {
  items: LauncherItem[]
  tabs: TabInfo[]
  bookmarks: BookmarksBar['items']
  active: TabInfo | undefined
} = $props()

const act = window.boogle.launcherAction
const here = $derived(hostOf(active?.url ?? ''))

// --- dragging: its own buttons to another place, and tabs and bookmarks into it ---
let dragged = $state<number | null>(null)
let target = $state<number | null>(null)
const incoming = $derived(ui.dragTab !== null || ui.dragBookmark !== null)

function drop(e: DragEvent, item?: LauncherItem) {
  e.preventDefault()
  e.stopPropagation()
  const { dragTab: tab, dragBookmark: bookmark } = ui
  const id = dragged
  const before = item?.id ?? null
  dragged = target = ui.dragTab = ui.dragBookmark = null
  if (tab !== null) act({ type: 'add', tab, before })
  else if (bookmark !== null) act({ type: 'addBookmark', id: bookmark, before })
  if (id === null || !item || id === item.id) return
  // It takes the other one's place, so on the way back it goes behind it.
  const from = items.findIndex((x) => x.id === id)
  const to = items.findIndex((x) => x.id === item.id)
  act({ type: 'place', id, before: from < to ? (items[to + 1]?.id ?? null) : item.id })
}

// --- the picker, which stays open so that several can be added ---
const open = $derived(ui.popover === 'launcher')
let top = $state(0)
let text = $state('')
let found = $state<Suggestion[]>([])
let run = 0

type Site = { url: string; title: string; icon: string | null }
const unique = (list: Site[]) => [...new Map(list.map((s) => [s.url, s])).values()]
const isSite = (url: string | null): url is string => /^https?:/.test(url ?? '')
const groups = $derived.by<{ name: string; sites: Site[] }[]>(() => {
  if (text.trim())
    return [{ name: 'Found', sites: unique(found.map((s) => ({ ...s, icon: iconOf(s.url) }))) }]
  return [
    {
      name: 'Open tabs',
      sites: unique(
        tabs
          .filter((t) => isSite(t.url))
          .map((t) => ({ url: t.url, title: t.title, icon: t.favicon })),
      ),
    },
    {
      name: 'Bookmarks',
      sites: unique(
        bookmarks.flatMap((b) =>
          isSite(b.url) ? [{ url: b.url, title: b.title, icon: b.icon }] : [],
        ),
      ),
    },
  ].filter((g) => g.sites.length)
})
/** An address that was typed rather than found. */
const typed = $derived(/^\S+\.\S+$|^https?:\/\/\S+$|^\S+:\d+/.test(text.trim()) ? text.trim() : '')

function iconOf(url: string): string | null {
  const host = hostOf(url)
  const same = (x: { url: string | null }) => hostOf(x.url ?? '') === host
  return tabs.find(same)?.favicon ?? bookmarks.find(same)?.icon ?? items.find(same)?.icon ?? null
}
async function search() {
  const mine = ++run
  if (!text.trim()) {
    found = []
    return
  }
  const list = await window.boogle.suggest({ text, source: 'local' })
  if (mine === run) found = list.filter((s) => isSite(s.url))
}
function toggle(s: Site) {
  const there = items.find((l) => l.url === s.url)
  if (there) act({ type: 'remove', id: there.id })
  else act({ type: 'addUrl', url: s.url, title: s.title })
}
function show(e: MouseEvent) {
  e.stopPropagation()
  if (open) {
    ui.popover = null
    return
  }
  const { bottom } = (e.currentTarget as HTMLElement).getBoundingClientRect()
  top = Math.max(8, Math.min(bottom + 6, window.innerHeight - 380))
  text = ''
  found = []
  run++
  ui.popover = 'launcher'
}
function submit(e: SubmitEvent) {
  e.preventDefault()
  if (!typed) return
  act({ type: 'addUrl', url: typed, title: typed })
  text = ''
  found = []
  run++
}
const focus = (e: HTMLElement) => e.focus()
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="launcher"
  class:ready={incoming}
  ondragover={(e) => (dragged !== null || incoming) && e.preventDefault()}
  ondrop={(e) => drop(e)}
>
  {#each items as l (l.id)}
    <button
      class="site"
      class:active={hostOf(l.url) === here}
      class:onto={target === l.id && dragged !== l.id}
      title={l.title}
      aria-label={l.title}
      draggable="true"
      ondragstart={() => (dragged = l.id)}
      ondragend={() => (dragged = target = null)}
      ondragenter={() => (dragged !== null || incoming) && (target = l.id)}
      ondrop={(e) => drop(e, l)}
      onclick={(e) => act({ type: 'open', id: l.id, newTab: e.ctrlKey })}
      onmousedown={(e) => e.button === 1 && e.preventDefault()}
      onauxclick={(e) => e.button === 1 && act({ type: 'open', id: l.id, newTab: true })}
      oncontextmenu={(e) => {
        e.preventDefault()
        act({ type: 'menu', id: l.id })
      }}
    >
      {#if l.icon}
        <!-- The site's own colours, softly behind its icon. -->
        <img class="glow" src={l.icon} alt="" draggable="false" />
        <img class="icon" src={l.icon} alt="" draggable="false" />
      {:else}<Icon name="globe" size={18} />{/if}
    </button>
  {/each}
  <button class="add" class:open aria-label="Add sites" title="Add sites, or drag tabs and bookmarks here" aria-expanded={open} onclick={show}>
    <Icon name="plus" size={14} />
  </button>
</div>

{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_noninteractive_element_interactions -->
  <form class="picker" aria-label="Add to launcher" style:top="{top}px" use:frost in:pop onclick={(e) => e.stopPropagation()} onsubmit={submit}>
    <input type="text" placeholder="Search or type an address" aria-label="Search or type an address" spellcheck="false" autocomplete="off" bind:value={text} oninput={search} use:focus />
    <div class="list">
      {#if typed}
        <button class="row"><Icon name="plus" size={14} /><span>Add {typed}</span></button>
      {/if}
      {#each groups as g (g.name)}
        <strong>{g.name}</strong>
        {#each g.sites as s (s.url)}
          {@const added = items.some((l) => l.url === s.url)}
          <button type="button" class="row" role="checkbox" aria-checked={added} title={s.url} onclick={() => toggle(s)}>
            {#if s.icon}<img src={s.icon} alt="" />{:else}<Icon name="globe" size={14} />{/if}
            <span>{s.title || s.url}</span>
            <i class:added></i>
          </button>
        {/each}
      {/each}
      {#if !typed && !groups.some((g) => g.sites.length)}
        <p>{text.trim() ? 'Nothing found. Type an address to add it.' : 'Type an address to add it.'}</p>
      {/if}
    </div>
  </form>
{/if}

<style>
  .launcher {
    display: grid;
    /* They share the row, so a few are wide and many are square. */
    grid-template-columns: repeat(auto-fit, minmax(48px, 1fr));
    gap: 6px;
    max-height: 40vh;
    overflow: hidden auto;
    scrollbar-width: none;
    border-radius: 12px;
    transition: box-shadow 0.12s;
  }
  .ready {
    box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 60%, transparent);
  }
  button {
    border: 0;
    color: var(--text);
    font: inherit;
    -webkit-app-region: no-drag;
  }
  .site,
  .add {
    position: relative;
    display: grid;
    place-items: center;
    height: 46px;
    padding: 0;
    overflow: hidden;
    border-radius: 12px;
    background: color-mix(in srgb, var(--text) 9%, transparent);
    transition:
      background 0.15s,
      opacity 0.15s,
      transform 0.15s;
  }
  .launcher :global(svg) {
    margin: 0;
  }
  .site:hover {
    background: color-mix(in srgb, var(--text) 16%, transparent);
  }
  .site:active {
    transform: scale(0.96);
  }
  .active {
    box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--text) 28%, transparent);
  }
  .onto {
    box-shadow: inset 0 0 0 2px var(--accent);
  }
  .icon {
    position: relative;
    width: 20px;
    height: 20px;
    border-radius: 5px;
    object-fit: contain;
  }
  .glow {
    position: absolute;
    inset: -20%;
    width: 140%;
    height: 140%;
    object-fit: cover;
    filter: blur(14px) saturate(1.6);
    opacity: 0;
    transition: opacity 0.15s;
  }
  .site:hover .glow {
    opacity: 0.2;
  }
  .active .glow {
    opacity: 0.45;
  }
  .add {
    background: color-mix(in srgb, var(--text) 4%, transparent);
    color: var(--text-muted);
    opacity: 0.6;
  }
  .add:only-child {
    height: 34px;
  }
  .add:is(:hover, .open) {
    background: color-mix(in srgb, var(--text) 12%, transparent);
    opacity: 1;
  }
  .picker {
    position: fixed;
    right: var(--pop-right);
    left: var(--pop-left, auto);
    z-index: 10;
    display: flex;
    flex-direction: column;
    gap: 6px;
    box-sizing: border-box;
    width: 300px;
    max-height: 372px;
    padding: 8px;
    border: 1px solid var(--border);
    border-radius: var(--radius-card);
    background-color: var(--tint-solid);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
    transform-origin: 50% 0;
  }
  input {
    flex: none;
    height: 32px;
    padding: 0 12px;
    border: 0;
    border-radius: var(--radius-pill);
    outline: none;
    background: var(--surface);
    color: var(--text);
    font: inherit;
  }
  .list {
    overflow: hidden auto;
    scrollbar-width: thin;
  }
  strong {
    display: block;
    padding: 8px 8px 4px;
    color: var(--text-muted);
    font-size: 11px;
    font-weight: 500;
  }
  p {
    margin: 0;
    padding: 10px 8px;
    color: var(--text-muted);
    font-size: 12px;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 100%;
    height: 32px;
    padding: 0 8px;
    border-radius: 8px;
    background: none;
    text-align: left;
  }
  .row:hover {
    background: var(--surface-hover);
  }
  .row :global(svg) {
    flex: none;
    margin: 0;
  }
  .row img {
    flex: none;
    width: 16px;
    height: 16px;
    border-radius: 4px;
    object-fit: contain;
  }
  .row span {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  i {
    flex: none;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    box-shadow: inset 0 0 0 1.5px var(--text-muted);
  }
  .added {
    background: var(--accent);
    box-shadow: inset 0 0 0 3px var(--tint-solid), 0 0 0 1.5px var(--accent);
  }
</style>
