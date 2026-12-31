<script lang="ts">
import type { Suggestion } from '@boogle/protocol'
import { describeUrl } from './display'
import { frost } from './frost'
import { ui } from './ui.svelte'

let {
  url,
  loading,
  blocked,
  dropping,
}: {
  url: string
  loading: boolean
  blocked: number | null
  /** Text or a link is being dragged over the bars, and would open in this tab or a new one. */
  dropping: 'here' | 'new' | null
} = $props()

let editing = $state(false)
let draft = $state('')
let input = $state<HTMLInputElement>()

$effect(() => {
  ui.editing = editing
})

const shown = $derived(describeUrl(url))

let local = $state<Suggestion[]>([])
let remote = $state<Suggestion[]>([])
let selected = $state(-1)
const items = $derived([...local, ...remote])
const open = $derived(ui.popover === 'suggest' && editing && items.length > 0)

// Bumped on every keystroke, so answers to older text are dropped.
let generation = 0
let timer: ReturnType<typeof setTimeout> | undefined

function dismiss() {
  generation++
  clearTimeout(timer)
  local = []
  remote = []
  selected = -1
  if (ui.popover === 'suggest') ui.popover = null
}

function typed() {
  const text = draft
  const mine = ++generation
  clearTimeout(timer)
  selected = -1
  if (!text.trim()) {
    dismiss()
    return
  }
  const got = (list: Suggestion[]) => {
    if (list.length) ui.popover = 'suggest'
  }
  void window.boogle.suggest({ text, source: 'local' }).then((list) => {
    if (mine !== generation) return
    local = list
    got(list)
  })
  timer = setTimeout(() => {
    void window.boogle.suggest({ text, source: 'search' }).then((list) => {
      if (mine !== generation) return
      remote = list
      got(list)
    })
  }, 150)
}

function choose(s: Suggestion) {
  if (s.kind === 'tab' && s.tabId !== undefined) {
    window.boogle.tabAction({ type: 'activate', id: s.tabId })
  } else {
    window.boogle.navigate({ url: s.url || s.title })
  }
  editing = false
  dismiss()
}

function keydown(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    if (open) e.stopPropagation()
    else editing = false
    dismiss()
  } else if (open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
    e.preventDefault()
    const step = e.key === 'ArrowDown' ? 1 : -1
    // -1 is the typed text itself, so the cycle has one extra stop.
    selected = ((selected + 1 + step + items.length + 1) % (items.length + 1)) - 1
  }
}

export function focus() {
  draft = url
  editing = true
  queueMicrotask(() => {
    input?.focus()
    input?.select()
  })
}

function submit(e: SubmitEvent) {
  e.preventDefault()
  const picked = open ? items[selected] : undefined
  if (picked) {
    choose(picked)
    return
  }
  if (draft.trim()) window.boogle.navigate({ url: draft })
  editing = false
  dismiss()
}
</script>

<form class="omnibox" class:editing class:dropping={dropping === 'here'} onsubmit={submit}>
  <button
    type="button"
    class="status"
    class:warn={shown.kind === 'insecure'}
    aria-label="Site information"
    disabled={shown.kind !== 'secure' && shown.kind !== 'insecure'}
    onclick={(e) => {
      e.stopPropagation()
      ui.siteAt = e.currentTarget.getBoundingClientRect().left - 8
      ui.popover = ui.popover === 'siteinfo' ? null : 'siteinfo'
    }}
  >
    {#if shown.kind === 'secure' || shown.kind === 'insecure'}
      <!-- Two sliders, whose knobs trade places on hover and while the popover is open. -->
      <svg class="tune" class:open={ui.popover === 'siteinfo'} viewBox="2 2 12 12" width="14" height="14" aria-hidden="true">
        <path d="M-12 5.2H4.2M7.8 5.2H28M6 7a1.8 1.8 0 1 1 0-3.6A1.8 1.8 0 0 1 6 7z" />
        <path d="M-12 10.8H8.2M11.8 10.8H28M10 12.6A1.8 1.8 0 1 1 10 9a1.8 1.8 0 0 1 0 3.6z" />
      </svg>
      {#if shown.kind === 'insecure'}Not secure{/if}
    {:else}
      <svg viewBox="0 0 16 16" width="12" height="12" aria-label="Search"><path d="M7 2a5 5 0 1 0 3 9l3.3 3.3 1-1L11 10A5 5 0 0 0 7 2zm0 1.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7z" fill="currentColor" /></svg>
    {/if}
  </button>
  {#if editing}
    <input
      bind:this={input}
      bind:value={draft}
      type="text"
      spellcheck="false"
      autocomplete="off"
      placeholder="Search or enter address"
      oninput={typed}
      onclick={(e) => e.stopPropagation()}
      onblur={() => {
        editing = false
        dismiss()
      }}
      onkeydown={keydown}
    />
  {:else}
    <button type="button" class="display" onclick={focus}>
      {#if dropping}
        <span class="placeholder">Drop to search {dropping === 'here' ? 'here' : 'in a new tab'}</span>
      {:else if shown.kind === 'empty'}
        <span class="placeholder">Search or enter address</span>
      {:else}
        <span class="host">{shown.host}</span><span class="rest">{shown.rest}</span>
      {/if}
    </button>
  {/if}
  {#if blocked === null && !editing}
    <span class="blocked" title="You turned off ad blocking for this site">Ads allowed</span>
  {:else if blocked && !editing}
    <span class="blocked" title="Ads and trackers blocked on this page">{blocked > 999 ? '999+' : blocked} blocked</span>
  {/if}
  {#if loading}<span class="bar"></span>{/if}
</form>

{#if open}
  <div class="suggestions" use:frost role="listbox">
    {#each items as s, i (`${s.kind}:${s.url}:${s.title}`)}
      <!-- mousedown would blur the input and close the list before the click lands -->
      <button
        type="button"
        role="option"
        aria-selected={i === selected}
        class:selected={i === selected}
        onmousedown={(e) => e.preventDefault()}
        onclick={() => choose(s)}
      >
        <span class="kind">{{ tab: 'Tab', bookmark: '★', history: '↺', search: '⌕' }[s.kind]}</span>
        <span class="title">{s.title || s.url}</span>
        {#if s.url}<span class="url">{s.url}</span>{/if}
      </button>
    {/each}
  </div>
{/if}

<style>
  .suggestions {
    position: fixed;
    top: var(--under-address, 74px);
    left: var(--suggest-left, 50%);
    transform: var(--suggest-shift, translateX(-50%));
    z-index: 10;
    width: var(--suggest-width, min(640px, calc(100% - 24px)));
    box-sizing: border-box;
    padding: 5px;
    border: 1px solid var(--border);
    border-radius: var(--radius-card);
    background-color: var(--tint-solid);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
  }
  .suggestions button {
    display: flex;
    align-items: baseline;
    gap: 10px;
    width: 100%;
    padding: 6px 10px;
    border: 0;
    border-radius: 8px;
    background: none;
    color: var(--text);
    font: inherit;
    text-align: left;
  }
  .suggestions button:hover,
  .suggestions button.selected {
    background: var(--surface-hover);
  }
  .kind {
    flex: none;
    width: 24px;
    color: var(--text-muted);
    font-size: 11px;
    text-align: center;
  }
  .title,
  .url {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .title {
    min-width: 0;
    flex: 0 1 auto;
  }
  .url {
    min-width: 0;
    flex: 1 2 0;
    color: var(--text-muted);
    font-size: 11px;
  }
  .omnibox {
    position: relative;
    display: flex;
    align-items: center;
    gap: 8px;
    width: min(640px, 100%);
    height: 28px;
    box-sizing: border-box;
    padding: 0 14px;
    border: 1px solid var(--border);
    border-radius: var(--radius-pill);
    background: var(--surface);
    overflow: hidden;
    transition: border-color 0.12s, background 0.12s;
  }
  .omnibox:hover {
    background: var(--surface-hover);
  }
  .omnibox:is(.editing, .dropping) {
    border-color: var(--accent);
  }
  .status {
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    display: flex;
    align-items: center;
    color: var(--text-muted);
    font-size: 11px;
    white-space: nowrap;
  }
  .status:enabled {
    gap: 6px;
    margin-left: -8px;
    padding: 4px 6px;
    border-radius: var(--radius-pill);
  }
  .status:enabled:is(:hover, :focus-visible) {
    background: var(--surface-hover);
    outline: none;
  }
  .tune {
    fill: none;
    stroke: currentColor;
    stroke-width: 1.4;
  }
  .tune path {
    transition: transform 0.28s cubic-bezier(0.3, 1.5, 0.6, 1);
  }
  .status:hover .tune path:first-child,
  .tune.open path:first-child {
    transform: translateX(4px);
  }
  .status:hover .tune path:last-child,
  .tune.open path:last-child {
    transform: translateX(-4px);
  }
  @media (prefers-reduced-motion: reduce) {
    .tune path {
      transition: none;
    }
  }
  .status.warn {
    color: var(--warn);
  }
  input,
  .display {
    flex: 1;
    min-width: 0;
    height: 100%;
    padding: 0;
    border: 0;
    background: none;
    color: var(--text);
    font: inherit;
    outline: none;
    text-align: left;
    user-select: text;
  }
  .display {
    cursor: text;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .host {
    color: var(--text);
  }
  .blocked {
    flex: none;
    color: var(--text-muted);
    font-size: 11px;
  }
  .rest,
  .placeholder {
    color: var(--text-muted);
  }
  .bar {
    position: absolute;
    left: 0;
    bottom: 0;
    height: 2px;
    width: 30%;
    background: var(--accent);
    animation: slide 1s ease-in-out infinite;
  }
  @keyframes slide {
    from { transform: translateX(-100%); }
    to { transform: translateX(340%); }
  }
</style>
