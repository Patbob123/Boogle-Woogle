<script lang="ts">
import { PERMISSION_KINDS, type PermissionKind, type SiteInfo } from '@boogle/protocol'
import { cubicOut } from 'svelte/easing'
import { fly } from 'svelte/transition'
import { PERMISSIONS } from '../../permissions'
import { frost } from './frost'
import Icon from './Icon.svelte'
import { duration, pop } from './motion'
import { ui } from './ui.svelte'

let { blocked }: { blocked: number } = $props()

let info = $state<SiteInfo | null>(null)
let view = $state<'main' | 'connection' | 'cookies' | 'settings' | 'css'>('main')
/** Something was changed that the page only notices when it asks again. */
let changed = $state(false)
/** The popover follows the height of what it shows, so going from one view to another glides. */
let height = $state(0)
/** Under the button, but never outside the window. */
const left = $derived(
  Math.max(8, Math.min(ui.siteAt, window.innerWidth - (view === 'css' ? 448 : 318))),
)

$effect(() => {
  if (ui.popover === 'siteinfo') void window.boogle.getSiteInfo().then((i) => (info = i))
  else {
    info = null
    view = 'main'
    changed = false
  }
})

const act = window.boogle.siteAction
const TITLES = {
  main: '',
  connection: 'Connection',
  cookies: 'Cookies and site data',
  settings: 'Site settings',
  css: 'Your own CSS',
}
const ANSWERS = [
  ['Ask', null],
  ['Allow', true],
  ['Block', false],
] as const
const secure = $derived(!!info?.origin.startsWith('https:'))
const cookies = $derived(`${info?.cookies ?? 0} ${info?.cookies === 1 ? 'cookie' : 'cookies'}`)

async function allow(origin: string, kind: PermissionKind, answer: boolean | null) {
  act({ type: 'permission', origin, kind, allow: answer })
  changed = true
  info = await window.boogle.getSiteInfo()
}
/** Tab indents, as in an editor; Escape still leaves. */
function indent(e: KeyboardEvent & { currentTarget: HTMLTextAreaElement }) {
  if (e.key !== 'Tab' || e.shiftKey) return
  e.preventDefault()
  const area = e.currentTarget
  area.setRangeText('  ', area.selectionStart, area.selectionEnd, 'end')
  area.dispatchEvent(new Event('input'))
}
const focus = (e: HTMLElement) => e.focus()
function done(run: () => void) {
  run()
  ui.popover = null
}
</script>

{#if ui.popover === 'siteinfo' && info}
  {@const { origin, permissions, adblock } = info}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="pop" use:frost class:wide={view === 'css'} style:left="{left}px" style:height={height ? `${height}px` : null} in:pop onclick={(e) => e.stopPropagation()}>
    <div class="size" bind:offsetHeight={height}>
      {#key view}
        <div class="view" in:fly={{ x: view === 'main' ? -28 : 28, duration: duration(200), easing: cubicOut }}>
          <header>
            {#if view !== 'main'}<button class="round" aria-label="Back to site information" onclick={() => (view = 'main')}><Icon name="back" /></button>{/if}
            <strong>{view === 'main' ? origin.replace(/^https?:\/\//, '') : TITLES[view]}</strong>
            <button class="round" aria-label="Close" onclick={() => (ui.popover = null)}><Icon name="close" /></button>
          </header>
          {#if view === 'main'}
            <button class="row" class:warn={!secure} style:--i={0} onclick={() => (view = 'connection')}>
              <Icon name="lock" /><span>{secure ? 'Connection is secure' : 'Connection is not secure'}</span><Icon name="forward" />
            </button>
            <button class="row" style:--i={1} onclick={() => (view = 'cookies')}>
              <Icon name="cookie" /><span>Cookies and site data</span><small>{info.cookies}</small><Icon name="forward" />
            </button>
            {#if adblock === 'disabled'}
              <div class="row" style:--i={2}><Icon name="shield" /><span>Ad blocking is off in the settings</span></div>
            {:else}
              <label class="row" style:--i={2}>
                <Icon name="shield" />
                <span>{adblock === 'on' ? `Ads and trackers blocked: ${blocked}` : 'Ad blocking is off for this site'}</span>
                <input type="checkbox" role="switch" aria-label="Block ads here" checked={adblock === 'on'} onchange={() => done(() => act({ type: 'adblock', origin, on: adblock !== 'on' }))} />
              </label>
            {/if}
            {#if permissions.length}<hr />{/if}
            {#each permissions as p, i (p.kind)}
              {@const { label, icon } = PERMISSIONS[p.kind]}
              <label class="row" style:--i={3 + i}>
                <Icon name={icon} /><span>{label}: {p.allow ? 'allowed' : 'blocked'}</span>
                <button class="again" aria-label="Reset {label}" title="Forget this, so the site asks again" onclick={() => allow(origin, p.kind, null)}><Icon name="reload" size={13} /></button>
                <input type="checkbox" role="switch" aria-label={label} checked={p.allow} onchange={() => allow(origin, p.kind, !p.allow)} />
              </label>
            {/each}
            <hr />
            <button class="row" style:--i={3 + permissions.length} onclick={() => (view = 'settings')}>
              <Icon name="settings" /><span>Site settings</span><Icon name="forward" />
            </button>
            <button class="row" style:--i={4 + permissions.length} onclick={() => (view = 'css')}>
              <Icon name="brush" /><span>Your own CSS</span>{#if info.css}<small>On</small>{/if}<Icon name="forward" />
            </button>
          {:else if view === 'connection'}
            <p>
              {secure
                ? 'What you send to this site, like passwords, is encrypted. Others on the network can’t read or change it.'
                : 'This page is not encrypted. Don’t type anything private: others on the network can read and change what you see and send.'}
            </p>
            {#if secure}<p>That says nothing about who runs the site, so check the address too.</p>{/if}
          {:else if view === 'settings'}
            {#each PERMISSION_KINDS as kind, i (kind)}
              {@const { label, icon } = PERMISSIONS[kind]}
              {@const now = permissions.find((p) => p.kind === kind)?.allow ?? null}
              <div class="row" style:--i={i} role="radiogroup" aria-label={label}>
                <Icon name={icon} /><span>{label}</span>
                <div class="choice" style:--at={ANSWERS.findIndex(([, a]) => a === now)}>
                  {#each ANSWERS as [text, answer] (text)}
                    <button role="radio" aria-checked={now === answer} onclick={() => allow(origin, kind, answer)}>{text}</button>
                  {/each}
                </div>
              </div>
            {/each}
            <hr />
            {#if changed}
              <button class="row" style:--i={0} onclick={() => done(() => window.boogle.navAction('reload'))}>
                <Icon name="reload" /><span>Reload the page to use this</span>
              </button>
            {/if}
            <button class="row" style:--i={PERMISSION_KINDS.length} onclick={() => done(() => act({ type: 'settings', origin }))}>
              <Icon name="tune" /><span>Open in Settings</span><Icon name="external" />
            </button>
          {:else if view === 'css'}
            <textarea
              aria-label="CSS for this site"
              placeholder={'body {\n  font-family: serif;\n}'}
              spellcheck="false"
              maxlength="100000"
              value={info.css}
              use:focus
              onkeydown={indent}
              oninput={(e) => {
                const css = e.currentTarget.value
                if (info) info.css = css
                act({ type: 'css', origin, css })
              }}
            ></textarea>
            <p>Used and saved as you type. If nothing happens, the site may insist on its own: add <code>!important</code>. Empty it to go back.</p>
          {:else}
            <p>This site can read {cookies}. They keep you signed in and remember your choices.</p>
            <button class="danger" onclick={() => done(() => act({ type: 'clearData', origin }))}>Delete and reload</button>
            <p>Signs you out here{origin.split('.').length > 2 ? ', and maybe on related sites' : ''}.</p>
          {/if}
        </div>
      {/key}
    </div>
  </div>
{/if}

<style>
  .pop {
    position: fixed;
    top: var(--under-address, 74px);
    z-index: 10;
    width: 310px;
    box-sizing: content-box;
    overflow: hidden;
    border: 1px solid var(--border);
    border-radius: var(--radius-card);
    background-color: var(--tint-solid);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
    transform-origin: 14px 0;
    transition:
      height 0.2s cubic-bezier(0.2, 0.8, 0.2, 1),
      width 0.2s cubic-bezier(0.2, 0.8, 0.2, 1),
      left 0.2s cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  .pop.wide {
    width: 440px;
  }
  textarea {
    display: block;
    width: calc(100% - 12px);
    height: 220px;
    box-sizing: border-box;
    margin: 2px 6px 8px;
    padding: 10px 12px;
    border: 1px solid var(--border);
    border-radius: 10px;
    outline: none;
    resize: none;
    background: var(--surface);
    color: var(--text);
    font: 12px / 1.5 monospace;
    white-space: pre;
    tab-size: 2;
  }
  textarea:focus {
    border-color: var(--accent);
  }
  .view {
    padding: 6px;
  }
  header {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 34px;
    padding: 0 2px 2px 10px;
  }
  header:has(> :nth-child(3)) {
    padding-left: 2px;
  }
  strong {
    flex: 1;
    min-width: 0;
    font-size: 14px;
    font-weight: 500;
    overflow-wrap: anywhere;
  }
  button {
    border: 0;
    background: none;
    color: var(--text);
    font: inherit;
  }
  .round,
  .again {
    flex: none;
    width: 28px;
    height: 28px;
    padding: 0;
    border-radius: 50%;
  }
  .row {
    display: flex;
    align-items: center;
    gap: 12px;
    width: 100%;
    min-height: 36px;
    box-sizing: border-box;
    padding: 0 10px;
    border-radius: 8px;
    text-align: left;
    animation: rise 0.24s calc(var(--i) * 28ms) cubic-bezier(0.2, 0.8, 0.2, 1) backwards;
  }
  @keyframes rise {
    from {
      opacity: 0;
      transform: translateY(-7px);
    }
  }
  .row > :global(svg) {
    margin: 0;
    opacity: 0.75;
  }
  .row span {
    flex: 1;
    min-width: 0;
  }
  .row.warn {
    color: var(--warn);
  }
  :is(button.row, label.row, .round, .again):hover,
  button:focus-visible {
    background: var(--surface-hover);
    outline: none;
  }
  /* Three answers, with a thumb that slides to the chosen one. */
  .choice {
    position: relative;
    display: grid;
    flex: none;
    grid-template-columns: repeat(3, 44px);
    padding: 2px;
    border-radius: var(--radius-pill);
    background: var(--surface);
  }
  .choice::before {
    content: '';
    position: absolute;
    inset: 2px auto 2px 2px;
    width: 44px;
    border-radius: var(--radius-pill);
    background: var(--surface-active);
    transform: translateX(calc(var(--at) * 100%));
    transition: transform 0.2s cubic-bezier(0.3, 1.4, 0.6, 1);
  }
  .choice button {
    position: relative;
    padding: 3px 0;
    border-radius: var(--radius-pill);
    color: var(--text-muted);
    font-size: 11px;
  }
  .choice button[aria-checked='true'] {
    color: var(--text);
  }
  small,
  p {
    color: var(--text-muted);
    font-size: 12px;
  }
  p {
    margin: 2px 10px 10px;
  }
  hr {
    margin: 5px 6px;
    border: 0;
    border-top: 1px solid var(--border);
  }
  .danger {
    margin: 0 10px 8px;
    padding: 6px 14px;
    border-radius: var(--radius-pill);
    background: color-mix(in srgb, var(--danger) 22%, transparent);
  }
  .danger:hover {
    background: color-mix(in srgb, var(--danger) 36%, transparent);
  }
  input {
    appearance: none;
    flex: none;
    position: relative;
    width: 32px;
    height: 18px;
    margin: 0;
    border-radius: var(--radius-pill);
    background: var(--surface-active);
    transition: background 0.15s;
  }
  input::after {
    content: '';
    position: absolute;
    top: 3px;
    left: 3px;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: var(--text);
    transition: transform 0.18s cubic-bezier(0.3, 1.6, 0.6, 1);
  }
  input:checked {
    background: var(--accent);
  }
  input:checked::after {
    background: var(--tint-solid);
    transform: translateX(14px);
  }
  input:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  @media (prefers-reduced-motion: reduce) {
    .pop,
    .row,
    .choice::before,
    input,
    input::after {
      animation: none;
      transition: none;
    }
  }
</style>
