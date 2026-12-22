<script lang="ts">
import type { SiteInfo } from '@boogle/protocol'
import { PERMISSION_LABELS } from './display'
import { ui } from './ui.svelte'

let { blocked }: { blocked: number } = $props()

let info = $state<SiteInfo | null>(null)

$effect(() => {
  if (ui.popover === 'siteinfo') void window.boogle.getSiteInfo().then((i) => (info = i))
  else info = null
})

function toggleAdblock() {
  if (!info) return
  window.boogle.setSiteAdblock({ origin: info.origin, on: info.adblock !== 'on' })
  ui.popover = null
}

async function reset(kind: SiteInfo['permissions'][number]['kind']) {
  if (!info) return
  window.boogle.resetSitePermission({ origin: info.origin, kind })
  info = await window.boogle.getSiteInfo()
}
</script>

{#if ui.popover === 'siteinfo' && info}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="pop" onclick={(e) => e.stopPropagation()}>
    <strong>{info.origin.replace(/^https?:\/\//, '')}</strong>
    <p>{info.origin.startsWith('https:') ? 'Connection is secure' : 'Connection is not secure'}</p>
    <div class="row">
      {#if info.adblock === 'disabled'}
        <span>Ad blocking is off in the settings</span>
      {:else}
        <span>{info.adblock === 'on' ? `Ads and trackers blocked: ${blocked}` : 'Ad blocking is off for this site'}</span>
        <button onclick={toggleAdblock}>{info.adblock === 'on' ? 'Turn off here' : 'Turn on'}</button>
      {/if}
    </div>
    {#each info.permissions as p (p.kind)}
      <div class="row">
        <span>{PERMISSION_LABELS[p.kind]}: {p.allow ? 'allowed' : 'blocked'}</span>
        <button onclick={() => reset(p.kind)}>Reset</button>
      </div>
    {:else}
      <p>No permissions granted or blocked.</p>
    {/each}
  </div>
{/if}

<style>
  .pop {
    position: fixed;
    top: 74px;
    left: 110px;
    z-index: 10;
    width: 290px;
    padding: 12px 14px;
    border: 1px solid var(--border);
    border-radius: var(--radius-card);
    background: var(--tint-solid);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
  }
  strong {
    font-weight: 500;
    overflow-wrap: anywhere;
  }
  p {
    margin: 6px 0 0;
    color: var(--text-muted);
    font-size: 12px;
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-top: 8px;
    font-size: 12px;
  }
  button {
    padding: 3px 10px;
    border: 0;
    border-radius: var(--radius-pill);
    background: var(--surface);
    color: var(--text);
    font: inherit;
    font-size: 11px;
  }
  button:hover {
    background: var(--surface-hover);
  }
</style>
