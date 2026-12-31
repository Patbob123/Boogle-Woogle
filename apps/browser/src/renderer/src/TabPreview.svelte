<script lang="ts">
import type { TabInfo, TabPreview } from '@boogle/protocol'
import { formatBytes } from '../../format'
import Icon from './Icon.svelte'
import { hostOf } from './site'
import { ui } from './ui.svelte'

let {
  tabs,
  shown,
  zen,
  width,
  height,
}: {
  tabs: TabInfo[]
  /** The tabs on screen, which need no picture. */
  shown: (number | undefined)[]
  zen: 'left' | 'right' | null
  width: number
  height: number
} = $props()

const WIDTH = 280
const PICTURE = 158
const at = $derived(ui.preview)
const tab = $derived(tabs.find((t) => t.id === at?.id))
const picture = $derived(!!tab?.url && !shown.includes(tab.id))

let found = $state<{ id: number; preview: TabPreview } | null>(null)
$effect(() => {
  const id = at?.id
  if (id === undefined) return
  let gone = false
  void window.boogle.getTabPreview(id).then((preview) => {
    if (!gone && preview) found = { id, preview }
  })
  return () => {
    gone = true
  }
})
const preview = $derived(found && found.id === tab?.id ? found.preview : null)

const place = $derived.by(() => {
  if (!at) return { x: 0, y: 0 }
  const fit = (n: number, room: number) => Math.max(8, Math.min(n, room))
  if (!zen) return { x: fit(at.left, width - WIDTH - 8), y: 42 }
  const tall = 66 + (picture ? PICTURE : 0)
  return {
    x: zen === 'left' ? 264 : width - 264 - WIDTH,
    y: fit(at.top, height - tall - 8),
  }
})
</script>

{#if at && tab}
  <div class="preview" role="tooltip" style:left="{place.x}px" style:top="{place.y}px" style:width="{WIDTH}px">
    {#if picture}
      <div class="picture" style:height="{PICTURE}px">
        {#if preview?.image}<img class="page" src={preview.image} alt="" />
        {:else if tab.favicon}<img class="icon" src={tab.favicon} alt="" />
        {:else}<Icon name="globe" size={28} />{/if}
      </div>
    {/if}
    <div class="text">
      <div class="title">{tab.title || tab.url || 'New tab'}</div>
      <div class="meta">
        <span class="host">{hostOf(tab.url) || 'Boogle Woogle'}</span>
        <span>{tab.asleep ? 'Asleep' : preview?.memory ? formatBytes(preview.memory) : ''}</span>
      </div>
    </div>
  </div>
{/if}

<style>
  /* Never under the mouse's feet: it is only there to look at. */
  .preview {
    position: fixed;
    z-index: 9;
    box-sizing: border-box;
    overflow: hidden;
    border: 1px solid var(--border);
    border-radius: var(--radius-card);
    background: var(--tint-solid);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
    pointer-events: none;
    animation: appear 0.12s ease-out;
  }
  @keyframes appear {
    from { opacity: 0; }
  }
  .picture {
    display: grid;
    place-items: center;
    overflow: hidden;
    background: var(--surface);
    color: var(--text-muted);
  }
  .page {
    width: 100%;
    height: 100%;
    object-fit: cover;
    object-position: top;
  }
  .icon {
    width: 32px;
    height: 32px;
    border-radius: 8px;
  }
  .text {
    padding: 10px 12px;
  }
  .title,
  .host {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .meta {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    height: 16px;
    margin-top: 3px;
    color: var(--text-muted);
    font-size: 12px;
    font-variant-numeric: tabular-nums;
  }
  .meta span:last-child {
    flex: none;
  }
</style>
