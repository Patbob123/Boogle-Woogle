<script lang="ts">
import type { CleanerInfo, CleanLevel, TabInfo } from '@boogle/protocol'
import { formatBytes } from './format'
import { frost } from './frost'
import Icon from './Icon.svelte'
import { pop } from './motion'
import { ui } from './ui.svelte'

let { tabs, isPrivate }: { tabs: TabInfo[]; isPrivate: boolean } = $props()

const open = $derived(ui.popover === 'cleaner')
let info = $state<CleanerInfo | null>(null)
let level = $state<CleanLevel>('min')
let busy = $state(false)
let done = $state('')

async function refresh() {
  info = await window.boogle.getCleanerInfo().catch(() => info)
}
$effect(() => {
  if (!open) return
  void refresh()
  const timer = setInterval(refresh, 2000)
  return () => {
    clearInterval(timer)
    done = ''
  }
})

const count = (n: number, one: string, many: string) =>
  `${n.toLocaleString('en')} ${n === 1 ? one : many}`
const share = $derived(info ? Math.min(1, info.memory / info.computer) : 0)
const biggest = $derived(
  (info?.tabs ?? []).slice(0, 4).flatMap(({ id, bytes }) => {
    const tab = tabs.find((t) => t.id === id)
    return tab ? [{ tab, bytes }] : []
  }),
)
const LEVELS: { id: CleanLevel; name: string }[] = [
  { id: 'min', name: 'Min' },
  { id: 'med', name: 'Med' },
  { id: 'max', name: 'Max' },
]
const parts = $derived(
  info
    ? [
        { on: true, name: 'Saved files (cache)', size: formatBytes(info.cache) },
        { on: true, name: 'List of downloads', size: count(info.downloads, 'entry', 'entries') },
        ...(info.history === null
          ? []
          : [
              {
                on: level !== 'min',
                name: 'History',
                size: count(info.history, 'visit', 'visits'),
              },
            ]),
        {
          on: level === 'max',
          name: 'Cookies and site data',
          size: count(info.cookies, 'cookie', 'cookies'),
        },
      ]
    : [],
)

async function clean() {
  busy = true
  try {
    const freed = await window.boogle.clean(level)
    // The question before the strongest level closes this panel.
    ui.popover = 'cleaner'
    await refresh()
    if (freed !== null) done = `Done. Freed ${formatBytes(freed)} of saved files.`
  } catch {
    done = 'Something went wrong. Not everything was cleaned.'
  } finally {
    busy = false
  }
}
async function sleep() {
  busy = true
  try {
    const n = await window.boogle.sleepTabs()
    await refresh()
    done = n
      ? `Put ${count(n, 'tab', 'tabs')} to sleep.`
      : 'No tab could sleep: they are in use, pinned, or have something unsaved.'
  } finally {
    busy = false
  }
}
</script>

{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_interactive_supports_focus -->
  <div class="pop" role="dialog" aria-label="Memory and cleaner" use:frost in:pop onclick={(e) => e.stopPropagation()}>
    <div class="memory">
      <svg viewBox="0 0 64 64" aria-hidden="true">
        <circle cx="32" cy="32" r="27" />
        <circle class="used" cx="32" cy="32" r="27" pathLength="100" stroke-dasharray="{share * 100} 100" />
      </svg>
      <div>
        <div class="big">{info ? formatBytes(info.memory) : '…'}</div>
        <div class="meta">{info ? `of this computer’s ${formatBytes(info.computer)} memory` : 'Measuring'}</div>
      </div>
    </div>
    {#each biggest as { tab, bytes } (tab.id)}
      <button class="row" title="Go to this tab" onclick={() => window.boogle.tabAction({ type: 'activate', id: tab.id })}>
        {#if tab.favicon}<img src={tab.favicon} alt="" />{:else}<Icon name={tab.url ? 'globe' : 'sun'} size={15} />{/if}
        <span class="name">{tab.title || 'New tab'}</span><span class="meta">{formatBytes(bytes)}</span>
      </button>
    {/each}
    <button class="wide" disabled={busy} onclick={sleep}>Put background tabs to sleep</button>
    <hr />
    <div class="levels" role="radiogroup" aria-label="How much to clean">
      {#each LEVELS as l (l.id)}
        <button role="radio" aria-checked={level === l.id} onclick={() => (level = l.id)}>{l.name}</button>
      {/each}
    </div>
    <ul>
      {#each parts as p (p.name)}
        <li class:off={!p.on}><span class="name">{p.name}</span><span class="meta">{p.on ? p.size : 'kept'}</span></li>
      {/each}
    </ul>
    {#if level === 'max'}<p class="meta">Signs you out of every website.</p>{/if}
    {#if isPrivate}<p class="meta">Cleans what this private window stored, and boogle’s list of downloads.</p>{/if}
    <button class="wide main" disabled={busy} onclick={clean}>{busy ? 'Working…' : 'Start cleaning'}</button>
    <p class="done" role="status">{done}</p>
  </div>
{/if}

<style>
  .pop {
    position: fixed;
    top: var(--pop-top, 72px);
    right: var(--pop-right, 12px);
    bottom: var(--pop-bottom, auto);
    left: var(--pop-left, auto);
    z-index: 10;
    transform-origin: var(--pop-origin, calc(100% - 14px) 0);
    width: 310px;
    max-height: calc(100vh - 84px);
    box-sizing: border-box;
    overflow: auto;
    padding: 12px;
    border: 1px solid var(--border);
    border-radius: var(--radius-card);
    background-color: var(--tint-solid);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
  }
  .memory {
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 2px 4px 10px;
  }
  .memory svg {
    flex: none;
    width: 64px;
    height: 64px;
    transform: rotate(-90deg);
  }
  circle {
    fill: none;
    stroke: var(--surface-active);
    stroke-width: 7;
  }
  .used {
    stroke: var(--accent);
    transition: stroke-dasharray 0.3s;
  }
  .big {
    font-size: 24px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
  .meta {
    color: var(--text-muted);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    height: 28px;
    padding: 0 6px;
    border-radius: 8px;
    background: none;
    text-align: left;
  }
  .row > :global(svg) {
    margin: 0;
  }
  .row img {
    width: 15px;
    height: 15px;
    border-radius: 3px;
    object-fit: contain;
  }
  .name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  button {
    border: 0;
    background: var(--surface);
    color: var(--text);
    font: inherit;
  }
  button:not(:disabled):hover {
    background: var(--surface-hover);
  }
  button:disabled {
    opacity: 0.6;
  }
  .wide {
    width: 100%;
    height: 32px;
    margin-top: 8px;
    border-radius: var(--radius-pill);
  }
  .main,
  .main:not(:disabled):hover {
    background: var(--accent);
    color: var(--tint-solid);
    font-weight: 600;
  }
  hr {
    margin: 12px 0;
    border: 0;
    border-top: 1px solid var(--border);
  }
  .levels {
    display: flex;
    padding: 3px;
    border-radius: var(--radius-pill);
    background: var(--surface);
  }
  .levels button {
    flex: 1;
    height: 26px;
    border-radius: var(--radius-pill);
    background: none;
  }
  .levels button[aria-checked='true'] {
    background: var(--surface-active);
  }
  ul {
    margin: 8px 0 0;
    padding: 0 6px;
    list-style: none;
  }
  li {
    display: flex;
    align-items: baseline;
    gap: 8px;
    padding: 4px 0;
  }
  .off {
    opacity: 0.5;
  }
  p {
    margin: 6px;
  }
  .done {
    min-height: 16px;
    margin-bottom: 0;
    font-size: 12px;
  }
</style>
