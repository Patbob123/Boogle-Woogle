<script lang="ts">
import type { DownloadInfo } from '@boogle/protocol'
import { formatBytes } from '../../format'
import { frost } from './frost'
import Icon from './Icon.svelte'
import { pop } from './motion'
import { ui } from './ui.svelte'

let { list }: { list: DownloadInfo[] } = $props()

const busy = $derived(list.some((d) => d.state === 'progressing'))
const open = $derived(ui.popover === 'downloads')
const act = window.boogle.downloadAction

function status(d: DownloadInfo): string {
  if (d.state === 'completed') return formatBytes(d.received)
  if (d.state === 'cancelled') return 'Cancelled'
  if (d.state === 'interrupted') return 'Failed'
  return d.total ? `${formatBytes(d.received)} of ${formatBytes(d.total)}` : formatBytes(d.received)
}
</script>

{#if list.length}
  <button
    class="btn"
    class:busy
    aria-label="Downloads"
    onclick={(e) => {
      e.stopPropagation()
      ui.popover = open ? null : 'downloads'
    }}
  ><Icon name="download" /></button>
{/if}

{#if open}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="pop" use:frost in:pop onclick={(e) => e.stopPropagation()}>
    {#if !list.length}<div class="none">No downloads yet.</div>{/if}
    {#each list as d (d.id)}
      <div class="row">
        <div class="info">
          <div class="name" title={d.name}>{d.name}</div>
          {#if d.state === 'progressing' && d.total}
            <div class="track"><div class="fill" style:width="{Math.min(100, (d.received / d.total) * 100)}%"></div></div>
          {/if}
          <div class="meta">{status(d)}</div>
          {#if d.program}<div class="meta">Can run programs: only open it if you trust it</div>{/if}
          {#if d.insecure}<div class="meta">Came over an unencrypted connection</div>{/if}
        </div>
        {#if d.state === 'progressing'}
          <button onclick={() => act({ type: 'cancel', id: d.id })}>Cancel</button>
        {:else}
          {#if d.state === 'completed'}<button onclick={() => act({ type: 'open', id: d.id })}>Open</button>{/if}
          <button onclick={() => act({ type: 'show', id: d.id })}>Folder</button>
          <button aria-label="Remove from list" onclick={() => act({ type: 'remove', id: d.id })}>×</button>
        {/if}
      </div>
    {/each}
    {#if list.length}<button class="clear" onclick={() => act({ type: 'clear', id: 0 })}>Clear finished</button>{/if}
  </div>
{/if}

<style>
  .btn {
    width: 28px;
    height: 28px;
    padding: 0;
    border: 0;
    border-radius: var(--radius-pill);
    background: none;
    color: var(--text);
    font-size: 14px;
  }
  .btn:hover {
    background: var(--surface-hover);
  }
  .btn.busy {
    color: var(--accent);
  }
  .pop {
    position: fixed;
    top: var(--pop-top, 72px);
    right: var(--pop-right, 12px);
    bottom: var(--pop-bottom, auto);
    left: var(--pop-left, auto);
    z-index: 10;
    transform-origin: var(--pop-origin, calc(100% - 48px) 0);
    width: 320px;
    max-height: 60vh;
    overflow: auto;
    padding: 6px;
    border: 1px solid var(--border);
    border-radius: var(--radius-card);
    background-color: var(--tint-solid);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
  }
  .none {
    padding: 6px;
    color: var(--text-muted);
  }
  .row {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px;
    border-radius: 8px;
  }
  .row:hover {
    background: var(--surface);
  }
  .info {
    flex: 1;
    min-width: 0;
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .meta {
    color: var(--text-muted);
    font-size: 11px;
  }
  .track {
    height: 3px;
    margin: 4px 0;
    border-radius: 2px;
    background: var(--border);
  }
  .fill {
    height: 100%;
    border-radius: 2px;
    background: var(--accent);
  }
  button:not(.btn) {
    padding: 3px 8px;
    border: 0;
    border-radius: var(--radius-pill);
    background: var(--surface);
    color: var(--text);
    font: inherit;
    font-size: 11px;
  }
  button:not(.btn):hover {
    background: var(--surface-hover);
  }
  .clear {
    display: block;
    margin: 4px auto 0;
  }
</style>
