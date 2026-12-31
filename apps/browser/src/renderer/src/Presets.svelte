<script lang="ts">
import type { Preset, PresetTab, TabGroup } from '@boogle/protocol'
import { type Piece, planGroup, planTab } from './drag'
import { frost } from './frost'
import Icon from './Icon.svelte'
import { pop } from './motion'
import { measureRows, tabOf } from './presets'
import { hostOf } from './site'
import { ui } from './ui.svelte'

let {
  presets,
  at,
  vertical,
}: {
  presets: Preset[]
  at: { x: number; y: number; width: number; height: number }
  vertical: boolean
} = $props()

const act = window.boogle.presetAction
const over = $derived(ui.overPreset)

let editId = $state<number | null>(null)
const edited = $derived(presets.find((p) => p.id === editId))
let removing = $state(false)
let address = $state('')
function edit(id: number | null) {
  editId = id
  removing = false
  address = ''
}

/** A new preset opens for editing once it is there. Until then, the newest one before it. */
let after = $state<number | null>(null)
$effect(() => {
  const newest = presets.at(-1)
  if (after === null || !newest || newest.id <= after) return
  after = null
  edit(newest.id)
})
function create(from: { type: 'window' } | null) {
  after = presets.at(-1)?.id ?? 0
  act({ type: 'create', name: '', from })
}
function open(p: Preset) {
  if (!p.tabs.length) return edit(p.id)
  act({ type: 'open', id: p.id })
  ui.popover = null
}

type Row = { group: TabGroup | undefined; tab: PresetTab | null; key: string }
/** Its tabs in order, with a label in front of each group. */
const rowsOf = (p: Preset): Row[] =>
  p.tabs.flatMap((tab, i) => {
    const group = p.groups.find((g) => g.id === tab.group)
    const row = { group, tab, key: `t${tab.id}` }
    const first = group && p.tabs[i - 1]?.group !== group.id
    return first ? [{ group, tab: null, key: `g${group.id}` }, row] : [row]
  })
const rows = $derived(edited ? rowsOf(edited) : [])
const colour = (g?: TabGroup) => (g ? `var(--group-${g.colour})` : null)
const count = (n: number) => `${n} ${n === 1 ? 'tab' : 'tabs'}`

// Rows are moved by their icon, the same way as tabs in the row above the page.
type Drag = { order: string; key: string; pieces: Piece[]; delta: number }
const order = $derived(rows.map((r) => `${r.key}:${r.group?.id}`).join())
let held = $state.raw<Drag | null>(null)
const drag = $derived(held?.order === order ? held : null)
let list = $state<HTMLElement>()
const dragged = $derived(rows.find((r) => r.key === drag?.key))
const plan = $derived.by(() => {
  if (!drag || !dragged) return null
  const { tab, group } = dragged
  return tab
    ? planTab(drag.pieces, tab.id, drag.delta)
    : planGroup(drag.pieces, group?.id ?? -1, drag.delta)
})
const lifted = (r: Row) =>
  !!dragged && (dragged.tab ? r.key === dragged.key : r.group?.id === dragged.group?.id)

function grab(e: PointerEvent, row: Row) {
  if (e.button !== 0 || !list) return
  e.preventDefault()
  const grip = e.currentTarget as HTMLElement
  const box = list
  const from = e.clientY + box.scrollTop
  grip.setPointerCapture(e.pointerId)
  held = { order, key: row.key, pieces: measureRows(box), delta: 0 }
  const move = (m: PointerEvent) => {
    const { top, bottom } = box.getBoundingClientRect()
    if (m.clientY < top + 20) box.scrollTop -= 8
    else if (m.clientY > bottom - 20) box.scrollTop += 8
    const pieces = held?.pieces ?? []
    const mine = pieces.filter((p) =>
      row.tab ? p.tab === row.tab.id : p.group === (row.group?.id ?? -1),
    )
    const low = (pieces[0]?.start ?? 0) - (mine[0]?.start ?? 0)
    const high = (pieces.at(-1)?.end ?? 0) - (mine.at(-1)?.end ?? 0)
    const delta = Math.max(low, Math.min(high, m.clientY + box.scrollTop - from))
    if (held) held = { ...held, delta }
  }
  const end = (commit: boolean) => {
    grip.removeEventListener('pointermove', move)
    grip.removeEventListener('pointerup', up)
    grip.removeEventListener('pointercancel', cancel)
    window.removeEventListener('keydown', key, true)
    if (!commit || !drop()) held = null
  }
  const up = () => end(true)
  const cancel = () => end(false)
  const key = (k: KeyboardEvent) => {
    if (k.key !== 'Escape') return
    k.stopPropagation()
    end(false)
  }
  grip.addEventListener('pointermove', move)
  grip.addEventListener('pointerup', up)
  grip.addEventListener('pointercancel', cancel)
  window.addEventListener('keydown', key, true)
}
/** False if everything stays where it is. */
function drop(): boolean {
  if (!drag || !dragged || !plan || !edited) return false
  const { tab, group } = dragged
  const before = tabOf(plan.next, drag.pieces)
  const last = edited.tabs.findLastIndex((t) => (tab ? t.id === tab.id : t.group === group?.id))
  const same = (edited.tabs[last + 1]?.id ?? null) === before
  if (same && (!tab || tab.group === plan.group)) return false
  const { id } = edited
  if (tab) act({ type: 'placeTab', id, tab: tab.id, before, group: plan.group })
  else if (group) act({ type: 'placeGroup', id, group: group.id, before })
  return true
}

/** The text a field starts with. After that it is the user's: news from main could undo typing. */
const starts = (e: HTMLInputElement, text: string) => {
  e.value = text
}
const focusEmpty = (e: HTMLInputElement) => {
  if (!e.value) e.focus()
}
const blurOnEnter = (e: KeyboardEvent) =>
  e.key === 'Enter' && (e.currentTarget as HTMLElement).blur()
</script>

{#snippet face(t: PresetTab)}
  {#if t.icon}<img src={t.icon} alt="" draggable="false" />{:else}<Icon name="globe" size={15} />{/if}
{/snippet}

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_interactive_supports_focus -->
<div
  class="presets"
  role="dialog"
  aria-label="Presets"
  style:left="{at.x}px"
  style:top="{at.y}px"
  style:width="{at.width}px"
  style:height="{at.height}px"
  use:frost
  in:pop
  onclick={(e) => e.stopPropagation()}
>
  {#if edited}
    {@const p = edited}
    {#key p.id}
      <header>
        <button class="round" aria-label="All presets" title="All presets" onclick={() => edit(null)}><Icon name="back" /></button>
        <input class="name" type="text" aria-label="Preset name" placeholder="Name this preset" maxlength="100" spellcheck="false" use:starts={p.name} use:focusEmpty oninput={(e) => act({ type: 'rename', id: p.id, name: e.currentTarget.value })} onkeydown={blurOnEnter} />
        <button class="pill" class:danger={removing} onclick={() => {
          if (!removing) {
            removing = true
            return
          }
          act({ type: 'remove', id: p.id })
          edit(null)
        }}>{removing ? 'Really delete it?' : 'Delete'}</button>
        <button class="pill main" disabled={!p.tabs.length} onclick={() => open(p)}>Open {count(p.tabs.length)}</button>
      </header>
      <div class="editor" data-preset={p.id} class:onto={over !== null}>
        <div class="rows" class:moving={drag !== null} bind:this={list}>
          {#each rows as r, i (r.key)}
            <div
              class="row"
              class:label={!r.tab}
              class:grouped={!!r.group}
              class:lifted={lifted(r)}
              class:above={over?.row === i}
              data-row={r.tab?.id ?? ''}
              data-in={r.group?.id ?? ''}
              style:--group={colour(dragged?.tab && r.key === dragged.key ? p.groups.find((g) => g.id === plan?.group) : r.group)}
              style:transform={plan?.shift[i] ? `translateY(${plan.shift[i]}px)` : null}
            >
              {#if r.tab}
                {@const t = r.tab}
                <!-- svelte-ignore a11y_no_static_element_interactions -->
                <span class="grip" title="Drag to move" onpointerdown={(e) => grab(e, r)}>{@render face(t)}</span>
                <input type="text" aria-label="Tab name" title="Click to rename" maxlength="1000" spellcheck="false" use:starts={t.title} oninput={(e) => act({ type: 'renameTab', id: p.id, tab: t.id, title: e.currentTarget.value })} onkeydown={blurOnEnter} />
                <small title={t.url}>{hostOf(t.url) || t.url}</small>
                <button class="round" aria-label="Open only this tab" title="Open only this tab" onclick={() => {
                  act({ type: 'openTab', id: p.id, tab: t.id })
                  ui.popover = null
                }}><Icon name="external" size={14} /></button>
                <button class="round" aria-label="Remove from preset" title="Remove from preset" onclick={() => act({ type: 'removeTab', id: p.id, tab: t.id })}><Icon name="close" size={13} /></button>
              {:else}
                <!-- svelte-ignore a11y_no_static_element_interactions -->
                <span class="chip" title="Drag to move the group" onpointerdown={(e) => grab(e, r)}>{r.group?.name || 'Group'}</span>
              {/if}
            </div>
          {/each}
          {#if over && over.row >= rows.length}<div class="end"></div>{/if}
          <p>{rows.length ? 'Drag more tabs or groups here' : 'Drag tabs or groups here'} from {vertical ? 'the sidebar' : 'the row at the top'}. Click a name to change it.</p>
        </div>
        <footer>
          <form onsubmit={(e) => {
            e.preventDefault()
            if (address.trim()) act({ type: 'addUrl', id: p.id, url: address.trim() })
            address = ''
          }}>
            <input type="text" placeholder="Add an address" aria-label="Add an address" spellcheck="false" autocomplete="off" bind:value={address} />
          </form>
          <button class="pill" onclick={() => act({ type: 'add', id: p.id, from: { type: 'window' }, before: null, group: null })}>Add all open tabs</button>
        </footer>
      </div>
    {/key}
  {:else}
    <header>
      <h2>Presets</h2>
      <button class="pill" onclick={() => create({ type: 'window' })}>Save open tabs</button>
      <button class="round" aria-label="Close presets" title="Close (Esc)" onclick={() => (ui.popover = null)}><Icon name="close" /></button>
    </header>
    <div class="grid">
      {#each presets as p (p.id)}
        {@const all = rowsOf(p)}
        <div class="card" class:onto={over?.id === p.id} data-preset={p.id}>
          <button class="inside" aria-label="Open {p.name || 'Untitled'}" title={p.tabs.length ? `Open ${count(p.tabs.length)}` : 'Empty: click to add tabs'} onclick={() => open(p)}>
            {#each all.slice(0, all.length > 5 ? 4 : 5) as r (r.key)}
              {#if r.tab}
                <span class="mini" class:grouped={!!r.group} style:--group={colour(r.group)}>{@render face(r.tab)}<span>{r.tab.title || r.tab.url}</span></span>
              {:else}
                <span class="mini"><span class="chip" style:--group={colour(r.group)}>{r.group?.name || 'Group'}</span></span>
              {/if}
            {:else}
              <span class="none">No tabs yet</span>
            {/each}
            {#if all.length > 5}<span class="none">and {all.slice(4).filter((r) => r.tab).length} more</span>{/if}
          </button>
          <div class="foot">
            <span class="title">{p.name || 'Untitled'}</span>
            <small>{count(p.tabs.length)}</small>
            <button class="round" aria-label="Edit {p.name || 'Untitled'}" title="Edit" onclick={() => edit(p.id)}><Icon name="pencil" size={15} /></button>
          </div>
        </div>
      {/each}
      <div class="card" class:onto={over !== null && over.id === null} data-preset="">
        <button class="inside new" onclick={() => create(null)}><Icon name="plus" size={20} /></button>
        <div class="foot"><span class="title">New preset</span></div>
      </div>
    </div>
    {#if !presets.length}<p>A preset is a set of tabs you open together, like one for school. Save the tabs you have open, or drag tabs and groups here.</p>{/if}
  {/if}
</div>

<style>
  .presets {
    position: fixed;
    /* Under the bars, which lie over the page in compact mode. */
    z-index: 4;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    padding: 18px 22px;
    border: 1px solid var(--border);
    border-radius: var(--radius-card);
    background-color: var(--tint-solid);
  }
  header,
  footer {
    flex: none;
    display: flex;
    align-items: center;
    gap: 8px;
  }
  header {
    padding-bottom: 16px;
  }
  h2 {
    flex: 1;
    margin: 0;
    font-size: 20px;
    font-weight: 600;
  }
  button {
    border: 0;
    background: none;
    color: var(--text);
    font: inherit;
  }
  button:focus-visible {
    outline: 2px solid var(--accent);
  }
  .pill {
    flex: none;
    height: 32px;
    padding: 0 14px;
    border-radius: var(--radius-pill);
    background: var(--surface-hover);
  }
  .pill:hover {
    background: var(--surface-active);
  }
  .main,
  .main:hover {
    background: var(--accent);
    color: var(--tint-solid);
    font-weight: 600;
  }
  .main:disabled {
    opacity: 0.5;
  }
  .danger {
    color: var(--danger);
  }
  .round {
    flex: none;
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    padding: 0;
    border-radius: 50%;
  }
  .round:hover {
    background: var(--surface-hover);
  }
  input {
    box-sizing: border-box;
    min-width: 0;
    height: 28px;
    padding: 0 8px;
    border: 1px solid transparent;
    border-radius: 8px;
    outline: none;
    background: none;
    color: var(--text);
    font: inherit;
    text-overflow: ellipsis;
  }
  input:hover {
    background: var(--surface);
  }
  input:focus {
    border-color: var(--accent);
    background: var(--surface);
  }
  .name {
    flex: 1;
    height: 36px;
    font-size: 20px;
    font-weight: 600;
  }
  p {
    margin: 12px 8px;
    color: var(--text-muted);
    font-size: 12px;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
    gap: 18px;
    margin: 0 -4px;
    padding: 4px;
    overflow: hidden auto;
    scrollbar-width: thin;
  }
  .inside {
    display: flex;
    flex-direction: column;
    gap: 7px;
    box-sizing: border-box;
    width: 100%;
    height: 146px;
    padding: 12px;
    overflow: hidden;
    border: 1px solid var(--border);
    border-radius: 14px;
    background: var(--surface);
    text-align: left;
    transition:
      background 0.15s,
      box-shadow 0.12s;
  }
  .inside:hover {
    background: var(--surface-hover);
  }
  .onto .inside,
  .editor.onto {
    box-shadow: 0 0 0 2px var(--accent);
  }
  .new {
    border-style: dashed;
    border-color: color-mix(in srgb, var(--text) 25%, transparent);
    background: none;
    color: var(--text-muted);
  }
  .mini {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 18px;
    font-size: 12px;
  }
  .mini.grouped {
    padding-left: 8px;
    border-left: 2px solid var(--group);
  }
  .mini > span:not(.chip),
  .title {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .none,
  small {
    color: var(--text-muted);
    font-size: 12px;
  }
  img {
    flex: none;
    width: 16px;
    height: 16px;
    border-radius: 4px;
    object-fit: contain;
  }
  .mini :global(svg) {
    margin: 0;
  }
  .foot {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 34px;
    padding-left: 4px;
  }
  .title {
    flex: 1;
    font-weight: 500;
  }
  .editor {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-height: 0;
    padding: 10px;
    border-radius: 14px;
    background: var(--surface);
    transition: box-shadow 0.12s;
  }
  .rows {
    flex: 1;
    min-height: 0;
    overflow: hidden auto;
    scrollbar-width: thin;
  }
  .row {
    position: relative;
    display: flex;
    align-items: center;
    gap: 6px;
    height: 38px;
    padding: 0 6px;
    border-radius: 10px;
  }
  .row:not(.label):hover {
    background: var(--surface);
  }
  .row.grouped:not(.label) {
    padding-left: 22px;
  }
  .row.grouped:not(.label)::before {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 12px;
    width: 2px;
    background: var(--group);
  }
  .row > input {
    flex: 1;
  }
  .row > small {
    max-width: 35%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .grip {
    flex: none;
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
  }
  .grip,
  .row .chip {
    cursor: grab;
    touch-action: none;
  }
  .chip {
    max-width: 100%;
    box-sizing: border-box;
    padding: 1px 9px;
    overflow: hidden;
    border: 1px solid color-mix(in srgb, var(--group) 60%, transparent);
    border-radius: var(--radius-pill);
    background: color-mix(in srgb, var(--group) 28%, transparent);
    font-size: 12px;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .moving .row:not(.lifted) {
    transition: transform 0.16s cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  .row.lifted {
    z-index: 1;
    background: color-mix(in srgb, var(--group, var(--text)) 18%, var(--tint-solid));
  }
  /* Where a dragged tab lands. */
  .above::after,
  .end {
    height: 2px;
    border-radius: 2px;
    background: var(--accent);
  }
  .above::after {
    content: '';
    position: absolute;
    top: -1px;
    right: 6px;
    left: 6px;
  }
  .end {
    margin: 0 6px -2px;
  }
  footer {
    padding-top: 10px;
  }
  form {
    flex: 1;
    display: flex;
  }
  footer input {
    flex: 1;
    height: 32px;
    padding: 0 14px;
    border-radius: var(--radius-pill);
    background: var(--surface);
  }
</style>
