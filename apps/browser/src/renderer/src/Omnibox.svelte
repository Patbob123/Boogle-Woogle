<script lang="ts">
import { describeUrl } from './display'

let { url, loading }: { url: string; loading: boolean } = $props()

let editing = $state(false)
let draft = $state('')
let input = $state<HTMLInputElement>()

const shown = $derived(describeUrl(url))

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
  if (draft.trim()) window.boogle.navigate({ url: draft })
  editing = false
}
</script>

<form class="omnibox" class:editing onsubmit={submit}>
  <span class="status" class:warn={shown.kind === 'insecure'}>
    {#if shown.kind === 'secure'}
      <svg viewBox="0 0 16 16" width="12" height="12" aria-label="Secure"><path d="M5 7V5a3 3 0 0 1 6 0v2h1v7H4V7zm1.5 0h3V5a1.5 1.5 0 0 0-3 0z" fill="currentColor" /></svg>
    {:else if shown.kind === 'insecure'}
      Not secure
    {:else}
      <svg viewBox="0 0 16 16" width="12" height="12" aria-label="Search"><path d="M7 2a5 5 0 1 0 3 9l3.3 3.3 1-1L11 10A5 5 0 0 0 7 2zm0 1.5a3.5 3.5 0 1 1 0 7 3.5 3.5 0 0 1 0-7z" fill="currentColor" /></svg>
    {/if}
  </span>
  {#if editing}
    <input
      bind:this={input}
      bind:value={draft}
      type="text"
      spellcheck="false"
      autocomplete="off"
      placeholder="Search or enter address"
      onblur={() => (editing = false)}
      onkeydown={(e) => e.key === 'Escape' && (editing = false)}
    />
  {:else}
    <button type="button" class="display" onclick={focus}>
      {#if shown.kind === 'empty'}
        <span class="placeholder">Search or enter address</span>
      {:else}
        <span class="host">{shown.host}</span><span class="rest">{shown.rest}</span>
      {/if}
    </button>
  {/if}
  {#if loading}<span class="bar"></span>{/if}
</form>

<style>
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
  .omnibox.editing {
    border-color: var(--accent);
  }
  .status {
    display: flex;
    align-items: center;
    color: var(--text-muted);
    font-size: 11px;
    white-space: nowrap;
  }
  .status.warn {
    color: #ffc86b;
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
