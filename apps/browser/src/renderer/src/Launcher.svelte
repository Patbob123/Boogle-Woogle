<script lang="ts">
import type { LauncherItem, TabInfo } from '@boogle/protocol'
import Icon from './Icon.svelte'
import { hostOf } from './site'
import { ui } from './ui.svelte'

let {
  items,
  tabs,
  active,
}: { items: LauncherItem[]; tabs: TabInfo[]; active: TabInfo | undefined } = $props()

const act = window.boogle.launcherAction
const here = $derived(hostOf(active?.url ?? ''))
const openSites = $derived(new Set(tabs.map((t) => hostOf(t.url))))

let dragged = $state<number | null>(null)
let target = $state<number | null>(null)

function drop(e: DragEvent, item?: LauncherItem) {
  e.preventDefault()
  e.stopPropagation()
  const id = dragged
  const tab = ui.dragTab
  dragged = target = ui.dragTab = null
  if (tab !== null) act({ type: 'add', tab })
  if (id === null || !item || id === item.id) return
  // It takes the other one's place, so on the way back it goes behind it.
  const from = items.findIndex((x) => x.id === id)
  const to = items.findIndex((x) => x.id === item.id)
  act({ type: 'place', id, before: from < to ? (items[to + 1]?.id ?? null) : item.id })
}
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="launcher"
  class:many={items.length > 6}
  class:ready={ui.dragTab !== null}
  ondragover={(e) => (dragged !== null || ui.dragTab !== null) && e.preventDefault()}
  ondrop={(e) => drop(e)}
>
  {#each items as l (l.id)}
    <button
      class:active={hostOf(l.url) === here}
      class:onto={target === l.id && dragged !== l.id}
      title={l.title}
      aria-label={l.title}
      draggable="true"
      ondragstart={() => (dragged = l.id)}
      ondragend={() => (dragged = target = null)}
      ondragenter={() => dragged !== null && (target = l.id)}
      ondrop={(e) => drop(e, l)}
      onclick={(e) => act({ type: 'open', id: l.id, newTab: e.ctrlKey })}
      onmousedown={(e) => e.button === 1 && e.preventDefault()}
      onauxclick={(e) => e.button === 1 && act({ type: 'open', id: l.id, newTab: true })}
      oncontextmenu={(e) => {
        e.preventDefault()
        act({ type: 'menu', id: l.id })
      }}
    >
      {#if l.icon}<img src={l.icon} alt="" draggable="false" />{:else}<Icon name="globe" size={18} />{/if}
      {#if openSites.has(hostOf(l.url))}<span class="dot"></span>{/if}
    </button>
  {:else}
    <button
      class="empty"
      disabled={!here && ui.dragTab === null}
      title="Or drag a tab here"
      onclick={() => active && act({ type: 'add', tab: active.id })}
    ><Icon name="plus" size={14} />{ui.dragTab === null ? 'Add this page to the launcher' : 'Drop it here'}</button>
  {/each}
</div>

<style>
  .launcher {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
    max-height: 40vh;
    overflow: hidden auto;
    scrollbar-width: none;
    border-radius: 12px;
  }
  .many {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
  .ready {
    outline: 1px dashed var(--accent);
    outline-offset: -1px;
  }
  button {
    position: relative;
    display: grid;
    place-items: center;
    height: 46px;
    padding: 0;
    border: 0;
    border-radius: 12px;
    background: var(--surface);
    color: var(--text);
    font: inherit;
    transition: background 0.12s;
    -webkit-app-region: no-drag;
  }
  button > :global(svg) {
    margin: 0;
  }
  button:not(:disabled):hover {
    background: var(--surface-hover);
  }
  .active {
    background: var(--surface-active);
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.18);
  }
  .onto {
    box-shadow: inset 0 0 0 1px var(--accent);
  }
  img {
    width: 20px;
    height: 20px;
    border-radius: 5px;
    object-fit: contain;
  }
  /* The site is open in a tab. */
  .dot {
    position: absolute;
    bottom: 4px;
    width: 4px;
    height: 4px;
    border-radius: 50%;
    background: var(--accent);
  }
  .empty {
    grid-column: 1 / -1;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    height: 34px;
    border: 1px dashed var(--border);
    background: none;
    color: var(--text-muted);
    font-size: 12px;
  }
</style>
