<script lang="ts">
import type { FindResult } from '@boogle/protocol'
import { ui } from './ui.svelte'

let { activeId }: { activeId: number | null } = $props()

let open = $state(false)
let text = $state('')
let result = $state<FindResult>({ ordinal: 0, matches: 0 })
let input = $state<HTMLInputElement>()

function search(forward: boolean, next: boolean) {
  if (!text) return
  window.boogle.findAction({ type: 'find', text, forward, next })
}

function close() {
  if (!open) return
  open = false
  ui.finding = false
  result = { ordinal: 0, matches: 0 }
  window.boogle.findAction({ type: 'stop' })
}

$effect(() => {
  const offs = [
    window.boogle.onFindResult((r) => {
      result = r
    }),
    window.boogle.onFindOpen(() => {
      open = true
      queueMicrotask(() => {
        input?.focus()
        input?.select()
        search(true, false)
      })
    }),
  ]
  return () => {
    for (const off of offs) off()
  }
})

// A different tab has no search going. Only writes here, so only the active tab is tracked.
// ($derived compares by value, so tab updates that keep the same active tab don't count.)
const currentTab = $derived(activeId)
$effect(() => {
  void currentTab
  open = false
  ui.finding = false
  result = { ordinal: 0, matches: 0 }
})

function onkeydown(e: KeyboardEvent) {
  if (e.key === 'Escape') close()
  else if (e.key === 'Enter') {
    e.preventDefault()
    search(!e.shiftKey, true)
  }
}
</script>

{#if open}
  <div class="find">
    <input
      bind:this={input}
      bind:value={text}
      type="text"
      placeholder="Find in page"
      spellcheck="false"
      autocomplete="off"
      oninput={() => (text ? search(true, false) : (window.boogle.findAction({ type: 'stop' }), (result = { ordinal: 0, matches: 0 })))}
      {onkeydown}
      onfocus={() => (ui.finding = true)}
      onblur={() => (ui.finding = false)}
    />
    <span class="count" class:none={text && result.matches === 0}>
      {text ? `${result.ordinal}/${result.matches}` : ''}
    </span>
    <button aria-label="Previous match" onclick={() => search(false, true)}>↑</button>
    <button aria-label="Next match" onclick={() => search(true, true)}>↓</button>
    <button aria-label="Close find" onclick={close}>×</button>
  </div>
{/if}

<style>
  .find {
    display: flex;
    align-items: center;
    gap: 2px;
    height: 28px;
    padding: 0 6px 0 14px;
    border: 1px solid var(--accent);
    border-radius: var(--radius-pill);
    background: var(--surface);
  }
  input {
    width: 130px;
    border: 0;
    background: none;
    color: var(--text);
    font: inherit;
    outline: none;
    user-select: text;
  }
  .count {
    min-width: 34px;
    color: var(--text-muted);
    font-size: 11px;
    text-align: right;
  }
  .count.none {
    color: var(--danger);
  }
  button {
    width: 22px;
    height: 22px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: none;
    color: var(--text);
    font-size: 13px;
  }
  button:hover {
    background: var(--surface-hover);
  }
</style>
