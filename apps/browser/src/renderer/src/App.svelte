<script lang="ts">
import type {
  BookmarksBar,
  DownloadInfo,
  ExtensionButton,
  HistoryEntry,
  LauncherItem,
  NavAction,
  PermissionPrompt,
  Preset,
  Question as QuestionInfo,
  TabsState,
  WindowLayout,
} from '@boogle/protocol'
import { untrack } from 'svelte'
import { PERMISSIONS } from '../../permissions'
import { SCENE, SCENE_VARS, SUN_BESIDE, skyOpacity } from '../../scene'
import { splitCards } from '../../split'
import AppMenu from './AppMenu.svelte'
import BookmarkEditor from './BookmarkEditor.svelte'
import Bookmarks from './Bookmarks.svelte'
import Downloads from './Downloads.svelte'
import { tintPath } from './display'
import FindBar from './FindBar.svelte'
import { dropFrost, frost, takeFrost } from './frost'
import { letGo, pressed } from './held'
import Icon from './Icon.svelte'
import Launcher from './Launcher.svelte'
import Omnibox from './Omnibox.svelte'
import Presets from './Presets.svelte'
import Question from './Question.svelte'
import SiteInfo from './SiteInfo.svelte'
import TabPreview from './TabPreview.svelte'
import TabStrip from './TabStrip.svelte'
import { ui } from './ui.svelte'

let tabsState = $state<TabsState>({
  tabs: [],
  activeId: null,
  canGoBack: false,
  canGoForward: false,
  bookmarked: false,
  groups: [],
  split: null,
  storeOffer: null,
})
let bar = $state<BookmarksBar>({ visible: false, items: [] })
let layout = $state<WindowLayout>({
  fullscreen: false,
  maximized: false,
  square: false,
  private: false,
  opacity: 100,
  buttons: { style: 'icons', side: 'left', colours: true, shown: [] },
  menuOpacity: 100,
  menuBlur: 0,
  compact: false,
  compactOn: false,
  zen: null,
  updateReady: false,
  previews: false,
  theme: {},
})
let question = $state<QuestionInfo | null>(null)
let prompt = $state<PermissionPrompt | null>(null)
let launcher = $state<LauncherItem[]>([])
let presets = $state.raw<Preset[]>([])
let downloads = $state<DownloadInfo[]>([])
let buttons = $state<ExtensionButton[]>([])
let omnibox = $state<{ focus(): void }>()

const active = $derived(tabsState.tabs.find((t) => t.id === tabsState.activeId))

$effect(() => {
  const offs = [
    window.boogle.onTabs((s) => {
      tabsState = s
    }),
    window.boogle.onLayout((l) => {
      layout = l
      for (const [name, value] of Object.entries(l.theme))
        document.documentElement.style.setProperty(name, value)
    }),
    window.boogle.onDownloads((d) => {
      downloads = d
    }),
    window.boogle.onExtensionButtons((b) => {
      buttons = b
    }),
    window.boogle.onPermissionPrompt((p) => {
      prompt = p
    }),
    window.boogle.onQuestion((q) => {
      question = q
      if (q) ui.popover = null
    }),
    window.boogle.onBookmarks((b) => {
      bar = b
    }),
    window.boogle.onLauncher((l) => {
      launcher = l
    }),
    window.boogle.onPresets((p) => {
      presets = p
    }),
    window.boogle.onPresetsOpen(() => {
      ui.popover = ui.popover === 'presets' ? null : 'presets'
    }),
    window.boogle.onDownloadsOpen(() => {
      ui.popover = 'downloads'
    }),
    window.boogle.onFocusOmnibox(() => omnibox?.focus()),
  ]
  return () => {
    for (const off of offs) off()
  }
})

// Where the page card starts: the same rows as in main's layout.ts.
let width = $state(0)
let height = $state(0)
const barsBottom = $derived(76 + (bar.visible ? 30 : 0))
const SIDEBAR = 264
const cardTop = $derived(layout.compact ? 8 : (layout.zen ? 8 : barsBottom) + (prompt ? 38 : 0))
const cardSides = $derived({
  left: layout.zen === 'left' && !layout.compact ? SIDEBAR : 8,
  right: layout.zen === 'right' && !layout.compact ? SIDEBAR : 8,
})

// Compact mode: the bars slide out over the page when the mouse gets to their edge, and while
// they are in use. The page is covered as long as they show, so every mouse move arrives here.
let hover = $state(false)
let hideTimer: ReturnType<typeof setTimeout> | undefined
const peek = $derived(
  layout.compact && (hover || ui.editing || ui.finding || ui.popover !== null || ui.moving),
)
/** How far a point is from the edge the bars are on. */
function fromEdge(e: MouseEvent): number {
  if (!layout.zen) return e.clientY
  return layout.zen === 'left' ? e.clientX : width - 1 - e.clientX
}
function mouseAt(distance: number) {
  if (distance < (peek ? (layout.zen ? SIDEBAR : barsBottom) : 8)) {
    clearTimeout(hideTimer)
    hideTimer = undefined
    hover = true
  } else if (hover) {
    // A moment of grace for a mouse that slips off.
    hideTimer ??= setTimeout(() => {
      hideTimer = undefined
      hover = false
    }, 150)
  }
}
// Text or a link dragged from a page: the address bar opens it in this tab, the rest of the bars in a new one.
let dropping = $state<'here' | 'new' | null>(null)
$effect(() => {
  // Bookmarks and launcher buttons are dragged too, and fields take text themselves.
  let own = false
  const placeOf = (e: DragEvent): typeof dropping => {
    const types = e.dataTransfer?.types ?? []
    if (own || !types.some((t) => t === 'text/plain' || t === 'text/uri-list')) return null
    const at = e.target instanceof Element ? e.target : null
    if (at?.closest('.omnibox')) return 'here'
    return at?.closest('.bars') && !at.closest('input') ? 'new' : null
  }
  const over = (e: DragEvent) => {
    if (!own) mouseAt(fromEdge(e))
    dropping = placeOf(e)
    if (!dropping) return
    e.preventDefault()
    e.stopPropagation()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
  }
  const drop = (e: DragEvent) => {
    const place = placeOf(e)
    dropping = null
    if (!place) return
    e.preventDefault()
    e.stopPropagation()
    const get = (type: string) => e.dataTransfer?.getData(type).trim() ?? ''
    const link = get('text/uri-list')
      .split(/[\r\n]+/)
      .find((l) => /^https?:/i.test(l))
    const text = (link ?? get('text/plain')).slice(0, 8192)
    if (text) window.boogle.tabAction({ type: 'drop', text, here: place === 'here' })
  }
  const leave = (e: DragEvent) => {
    if (e.relatedTarget) return
    dropping = null
    if (!own) mouseAt(Infinity)
  }
  const start = () => {
    own = true
  }
  const end = () => {
    own = false
  }
  const listeners = { dragover: over, drop, dragleave: leave, dragstart: start, dragend: end }
  const all = Object.entries(listeners) as [string, EventListener][]
  for (const [type, run] of all) window.addEventListener(type, run, true)
  return () => {
    for (const [type, run] of all) window.removeEventListener(type, run, true)
  }
})
const card = $derived({
  x: cardSides.left,
  y: cardTop,
  width: width - cardSides.left - cardSides.right,
  height: height - cardTop - 8,
})
/** The presets are where the page is, but never under the bars: tabs are dragged from there. */
const presetsAt = $derived.by(() => {
  const left = layout.zen === 'left' ? SIDEBAR : 8
  const right = layout.zen === 'right' ? SIDEBAR : 8
  const top = (layout.zen ? 8 : barsBottom) + (prompt ? 38 : 0)
  return { x: left, y: top, width: width - left - right, height: height - top - 8 }
})
const split = $derived(tabsState.split)
const cards = $derived(
  (split ? splitCards(card, split.ratio) : [card]).map((rect, i) => ({
    rect,
    tab: split ? tabsState.tabs.find((t) => t.id === (i ? split.right : split.left)) : active,
  })),
)
// A new tab page brings its own tint, but until it has loaded the card would be a hole.
const holes = $derived(
  cards.filter(({ tab }) => tab && (tab.url !== '' || !tab.loading)).map((c) => c.rect),
)

// Dragging the gap between two pages. This UI is above them meanwhile, so it gets every mouse move. It
// goes there as soon as the mouse is on the gap: doing so after the press can cancel the drag.
let onGap = $state(false)
let resizing = $state(false)
$effect(() => {
  // Without a split there is no gap to leave.
  if (!split) onGap = resizing = false
})
function resize(e: PointerEvent) {
  if (!resizing || !split) return
  if (!(e.buttons & 1)) {
    if (letGo(e)) resizing = false
    return
  }
  letGo(e)
  const share = (e.clientX - card.x - 4) / (card.width - 8)
  const ratio = Math.min(0.8, Math.max(0.2, share))
  window.boogle.tabAction({ type: 'splitRatio', id: split.left, ratio })
}

const nav = window.boogle.navAction

const controls = $derived({
  close: { label: 'Close window', icon: 'close' },
  minimize: { label: 'Minimize', icon: 'minus' },
  maximize: layout.maximized
    ? ({ label: 'Restore', icon: 'restore' } as const)
    : ({ label: 'Maximize', icon: 'maximize' } as const),
} as const)

function clickExtension(e: MouseEvent, id: string, button: 'main' | 'menu') {
  e.preventDefault()
  const right = (e.currentTarget as HTMLElement).getBoundingClientRect().right
  window.boogle.clickExtension({ id, button, right })
}

// Long-press (or right-click) on back/forward lists the pages in that direction.
let hist = $state<{ dir: 'back' | 'forward'; entries: HistoryEntry[] } | null>(null)
let pressTimer: ReturnType<typeof setTimeout> | undefined
let longPressed = false

async function showHistory(dir: 'back' | 'forward') {
  const entries = await window.boogle.getHistory(dir)
  if (!entries.length) return
  hist = { dir, entries }
  ui.popover = 'history'
}
function pressStart(e: PointerEvent, held: () => void) {
  longPressed = false
  clearTimeout(pressTimer)
  if (e.button !== 0) return
  pressTimer = setTimeout(() => {
    longPressed = true
    held()
  }, 450)
}
function pressEnd() {
  clearTimeout(pressTimer)
}
function press(e: MouseEvent, action: NavAction) {
  // The click that ends a long-press must neither navigate nor close what the press opened.
  if (longPressed) e.stopPropagation()
  else nav(action)
  longPressed = false
}
function showReload() {
  ui.popover = 'reload'
}

// Tell main whether a popover or the compact bars are open so it can raise this UI above the page.
$effect(() => {
  const above =
    ui.popover !== null || ui.preview !== null || peek || onGap || resizing || question !== null
  // Changing it while the mouse is down would end the drag that may be going on.
  if (!ui.holding) window.boogle.setOverlay(above)
})
// Frosted popovers need a picture of what is behind them.
const frosted = $derived(layout.menuOpacity < 100 && (ui.popover !== null || question !== null))
const takePicture = () =>
  void takeFrost(
    cards.map(({ rect, tab }) => ({ rect, id: tab?.id })),
    { width, height },
    layout,
  )
$effect(() => {
  if (!frosted) return
  untrack(takePicture)
  return dropFrost
})
// Zooming from the menu changes the page behind it, which takes a moment.
const zoom = $derived(active?.zoom)
$effect(() => {
  void [zoom, width, height]
  if (!untrack(() => frosted)) return
  const timer = setTimeout(takePicture, 200)
  return () => clearTimeout(timer)
})
// Switching tabs dismisses popovers.
const activeTabId = $derived(tabsState.activeId)
$effect(() => {
  void activeTabId
  ui.popover = null
})
</script>

{#if question}<Question {question} square={layout.fullscreen || layout.maximized || layout.square} />{/if}

<svelte:window bind:innerWidth={width} bind:innerHeight={height} onclick={() => (ui.popover = null)} onkeydown={(e) => e.key === 'Escape' && !ui.moving && (ui.popover = null)} onblur={() => {
  // Presets are edited with other windows at hand.
  if (ui.popover !== 'presets') ui.popover = null
}} onpointermove={(e) => {
  mouseAt(fromEdge(e))
  resize(e)
}} onpointerup={() => (resizing = false)} />
<svelte:document onmouseleave={() => {
  mouseAt(Infinity)
  onGap = false
}} />

<div class="frame" class:fullscreen={layout.fullscreen} class:square={layout.maximized || layout.square} class:private={layout.private} class:popover={ui.popover !== null || ui.moving} class:compact={layout.compact} class:peek class:zen={layout.zen} class:left={layout.zen === 'left'} style:--opacity="{layout.opacity}%">
  <div class="tint" style:clip-path={tintPath(width, height, holes)}></div>
  {#if layout.zen}
    <!-- The new tab page draws the same scene in the same place, so the two look like one. -->
    <div class="scenery" style="{SCENE_VARS};--clear:{skyOpacity(layout.opacity)};{layout.zen === 'right' ? SUN_BESIDE : ''}" style:clip-path={tintPath(width, height, holes)}>{@html SCENE}</div>
    {#if !layout.compact}<div class="panel"></div>{/if}
  {/if}
  {#if split && cards[1]}
    {#each cards as { rect, tab }, i (i)}
      {#if tab?.id === tabsState.activeId}
        <div class="ring" style:left="{rect.x - 2}px" style:top="{rect.y - 2}px" style:width="{rect.width}px" style:height="{rect.height}px"></div>
      {/if}
    {/each}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="gap"
      class:resizing
      title="Drag to resize, double click for equal halves"
      style:left="{cards[1].rect.x - 8}px"
      style:top="{card.y}px"
      style:height="{card.height}px"
      onpointerdown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        pressed(e)
        resizing = true
      }}
      onpointerenter={() => (onGap = true)}
      onpointerleave={() => (onGap = false)}
      ondblclick={() => window.boogle.tabAction({ type: 'splitRatio', id: split.left, ratio: 0.5 })}
    ></div>
  {/if}
  {#if layout.compact && !peek}<div class="handle"></div>{/if}
  <div class="bars" class:dropping={dropping === 'new'}>
    <header class="top">
      {#if layout.buttons.shown.length}
        <div class="controls {layout.buttons.style} {layout.buttons.side}" class:colours={layout.buttons.colours}>
          {#each layout.buttons.shown as b (b)}
            {@const { label, icon } = controls[b]}
            <button class={b} aria-label={label} title={label} onclick={() => window.boogle.windowControl(b)}>{#if layout.buttons.style === 'icons'}<Icon name={icon} />{/if}</button>
          {/each}
        </div>
      {/if}
      <TabStrip tabs={tabsState.tabs} activeId={tabsState.activeId} vertical={layout.zen !== null} groups={tabsState.groups} previews={layout.previews} />
    </header>
    <div class="toolbar">
      <div class="nav">
        <button
          aria-label="Back"
          disabled={!tabsState.canGoBack}
          onpointerdown={(e) => pressStart(e, () => void showHistory('back'))}
          onpointerup={pressEnd}
          onpointerleave={pressEnd}
          oncontextmenu={(e) => (e.preventDefault(), void showHistory('back'))}
          onclick={(e) => press(e, 'back')}><Icon name="back" /></button>
        <button
          aria-label="Forward"
          disabled={!tabsState.canGoForward}
          onpointerdown={(e) => pressStart(e, () => void showHistory('forward'))}
          onpointerup={pressEnd}
          onpointerleave={pressEnd}
          oncontextmenu={(e) => (e.preventDefault(), void showHistory('forward'))}
          onclick={(e) => press(e, 'forward')}><Icon name="forward" /></button>
        <button
          aria-label={active?.loading ? 'Stop' : 'Reload'}
          title={active?.loading ? 'Stop' : 'Reload (hold for more)'}
          onpointerdown={(e) => pressStart(e, showReload)}
          onpointerup={pressEnd}
          onpointerleave={pressEnd}
          oncontextmenu={(e) => (e.preventDefault(), showReload())}
          onclick={(e) => press(e, active?.loading ? 'stop' : 'reload')}><Icon name={active?.loading ? 'close' : 'reload'} /></button>
      </div>
      <Omnibox bind:this={omnibox} url={active?.url ?? ''} blocked={active ? active.blocked : 0} loading={active?.loading ?? false} {dropping} />
      <div class="right">
        {#if layout.private}<span class="badge">Private</span>{/if}
        {#if active && active.reader !== 'no'}
          <button
            class="menu-btn star"
            class:on={active.reader === 'on'}
            aria-label={active.reader === 'on' ? 'Leave reader mode' : 'Reader mode'}
            title="{active.reader === 'on' ? 'Leave reader mode' : 'Reader mode'} (Ctrl+Alt+R)"
            onclick={() => nav('reader')}><Icon name="reader" /></button>
        {/if}
        {#if /^https?:/.test(active?.url ?? '')}
          <button
            class="menu-btn star"
            class:on={tabsState.bookmarked}
            aria-label={tabsState.bookmarked ? 'Edit bookmark' : 'Bookmark this page'}
            title="{tabsState.bookmarked ? 'Edit bookmark' : 'Bookmark this page'} (Ctrl+D)"
            onclick={() => window.boogle.bookmarkPage()}><Icon name="star" filled={tabsState.bookmarked} /></button>
        {/if}
        <FindBar activeId={tabsState.activeId} />
        {#if active && active.zoom !== 100}
          <button class="zoom" title="Reset zoom" onclick={() => nav('zoomReset')}>{active.zoom}%</button>
        {/if}
        {#if tabsState.storeOffer}
          {@const offer = tabsState.storeOffer}
          <button class="store" disabled={offer.state !== 'add'} onclick={() => window.boogle.addStoreExtension()}>
            {#if offer.state === 'add'}Add to Boogle{:else if offer.state === 'added'}Added{:else}Adding… {Math.round(offer.progress * 100)}%{/if}
          </button>
        {/if}
        {#each buttons as b (b.id)}
          <button
            class="menu-btn ext"
            aria-label={b.title}
            title={b.title}
            onclick={(e) => clickExtension(e, b.id, 'main')}
            oncontextmenu={(e) => clickExtension(e, b.id, 'menu')}
          >
            {#if b.icon}<img src={b.icon} alt="" />{:else}{b.title.slice(0, 1)}{/if}
            {#if b.badge}<span class="count" style:background={b.badgeColor}>{b.badge}</span>{/if}
          </button>
        {/each}
        {#if layout.compactOn}
          <button
            class="menu-btn star on"
            aria-label="Compact mode is on"
            title="Compact mode is on: the bars hide on websites. Click to turn it off (Ctrl+Alt+C)"
            onclick={() => window.boogle.menuCommand('compact')}><Icon name="compact" /></button>
        {/if}
        <button
          class="menu-btn"
          aria-label="Presets"
          title="Presets: tabs you open together (Ctrl+Alt+P)"
          aria-haspopup="dialog"
          aria-expanded={ui.popover === 'presets'}
          onclick={(e) => {
            e.stopPropagation()
            ui.popover = ui.popover === 'presets' ? null : 'presets'
          }}><Icon name="presets" /></button>
        <Downloads list={downloads} />
        <button
          class="menu-btn"
          class:update={layout.updateReady}
          aria-label="Menu"
          title={layout.updateReady ? 'Menu: a security update is available' : undefined}
          aria-haspopup="menu"
          aria-expanded={ui.popover === 'menu'}
          onclick={(e) => {
            e.stopPropagation()
            ui.popover = ui.popover === 'menu' ? null : 'menu'
          }}><Icon name="menu" /></button>
      </div>
    </div>
    {#if layout.zen}
      <Launcher items={launcher} tabs={tabsState.tabs} bookmarks={bar.items} {active} />
    {/if}
    {#if bar.visible}
      <Bookmarks items={bar.items} />
    {/if}
  </div>
  {#if prompt}
    {@const p = prompt}
    <div class="prompt" role="alertdialog" aria-label="Permission request">
      <span><b>{p.origin.replace(/^https:\/\//, '')}</b> wants to use: {p.kinds.map((k) => PERMISSIONS[k].label).join(', ')}</span>
      <button onclick={() => window.boogle.answerPermission({ id: p.id, answer: 'allow' })}>Allow</button>
      <button onclick={() => window.boogle.answerPermission({ id: p.id, answer: 'block' })}>Block</button>
      <button aria-label="Not now" onclick={() => window.boogle.answerPermission({ id: p.id, answer: 'dismiss' })}>×</button>
    </div>
  {/if}
  {#if ui.popover === 'presets'}<Presets {presets} at={presetsAt} vertical={layout.zen !== null} />{/if}
  <BookmarkEditor />
  <AppMenu zoom={active?.zoom ?? 100} bookmarksBar={bar.visible} updateReady={layout.updateReady} compact={layout.compactOn} zen={layout.zen !== null} />
  <TabPreview tabs={tabsState.tabs} shown={cards.map((c) => c.tab?.id)} zen={layout.zen} {width} {height} />
  <SiteInfo blocked={active?.blocked ?? 0} />
  {#if ui.popover === 'reload'}
    <div class="hist reload" role="menu" use:frost>
      <button role="menuitem" onclick={() => nav('reload')}>Reload <kbd>Ctrl+R</kbd></button>
      <button role="menuitem" title="Fetch everything again instead of using saved copies" onclick={() => nav('hardReload')}>Hard reload <kbd>Ctrl+Shift+R</kbd></button>
    </div>
  {/if}
  {#if ui.popover === 'history' && hist}
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <div class="hist" use:frost onclick={(e) => e.stopPropagation()}>
      {#each hist.entries as entry (entry.index)}
        <button
          title={entry.url}
          onclick={() => {
            window.boogle.goToHistory({ index: entry.index })
            ui.popover = null
          }}>{entry.title}</button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .menu-btn.update {
    position: relative;
  }
  .menu-btn.update::after {
    content: '';
    position: absolute;
    top: 4px;
    right: 4px;
    width: 7px;
    height: 7px;
    border-radius: var(--radius-pill);
    background: var(--accent);
  }
  .frame {
    position: fixed;
    inset: 0;
    border-radius: 14px;
    overflow: hidden;
  }
  .tint {
    position: fixed;
    inset: 0;
    z-index: -1;
    box-sizing: border-box;
    /* Here and not on the frame, where it would keep the mouse from the tabs at the very top. */
    border: 1px solid var(--edge, var(--border));
    border-radius: inherit;
    background: linear-gradient(
      115deg,
      color-mix(in srgb, var(--tint-base) var(--opacity), transparent),
      color-mix(in srgb, color-mix(in srgb, var(--tint-base) 80%, var(--accent)) var(--opacity), transparent)
    );
  }
  .zen .tint {
    background: color-mix(in srgb, var(--tint-base) var(--opacity), transparent);
  }
  .scenery {
    position: fixed;
    inset: 0;
    z-index: -1;
    color-scheme: var(--scheme, dark);
    pointer-events: none;
  }
  .scenery :global(svg) {
    display: block;
    width: 100%;
    height: 100%;
  }
  /* The sidebar's glass. Not on the bars themselves: a filter there would move the menus inside them. */
  .panel {
    position: fixed;
    inset: 8px 8px 8px auto;
    z-index: -1;
    box-sizing: border-box;
    width: 248px;
    border: 1px solid color-mix(in srgb, var(--text) 14%, transparent);
    border-radius: var(--radius-card);
    background: color-mix(in srgb, var(--tint-base) 42%, transparent);
    backdrop-filter: blur(28px) saturate(1.4);
  }
  .left .panel {
    inset: 8px auto 8px 8px;
  }
  /* Split view: which page is the active one, and the handle between the two. */
  .ring {
    position: fixed;
    border: 2px solid color-mix(in srgb, var(--accent) 75%, transparent);
    border-radius: 14px;
    pointer-events: none;
  }
  .gap {
    position: fixed;
    width: 8px;
    cursor: col-resize;
    touch-action: none;
  }
  .gap::after {
    content: '';
    position: absolute;
    inset: calc(50% - 20px) 2px;
    border-radius: var(--radius-pill);
    background: var(--surface-active);
    transition: background 0.12s;
  }
  .gap:is(:hover, .resizing)::after {
    background: var(--accent);
  }
  .frame.fullscreen {
    display: none;
  }
  .frame.square {
    border-radius: 0;
  }
  .square .tint {
    border: 0;
  }
  .top {
    height: 40px;
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 0 12px;
    -webkit-app-region: drag;
  }
  /* The empty parts of the bars move the window; a double click there maximizes it. */
  .toolbar {
    -webkit-app-region: drag;
  }
  .toolbar :global(button),
  .toolbar :global(form),
  .toolbar :global(input) {
    -webkit-app-region: no-drag;
  }
  /* Drag areas swallow clicks, and a click outside has to close the popover. Tabs being moved need the mouse too. */
  .frame:is(.popover, .compact) :is(.top, .toolbar, :global(.bookmarks)) {
    -webkit-app-region: no-drag;
  }
  /* They hide and show by the mouse, which drag areas would swallow. Hidden ones can still take the
     keyboard, which is what brings them out. */
  .compact .bars {
    position: absolute;
    inset: 0 0 auto;
    z-index: 5;
    border-radius: 0 0 var(--radius-card) var(--radius-card);
    background: var(--tint-base);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
  }
  .compact:not(.peek) .bars {
    opacity: 0;
    pointer-events: none;
  }
  .compact.peek .bars {
    animation: drop 0.13s ease-out;
  }
  /* Text is dragged over them: it opens in a new tab. */
  .dropping :global(.strip) {
    border-radius: var(--radius-card);
    box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--accent) 60%, transparent);
  }
  /* Where the hidden bars are: in the gap between the page and the window's edge. */
  .handle {
    position: fixed;
    top: 2px;
    left: calc(50% - 32px);
    width: 64px;
    height: 4px;
    border-radius: var(--radius-pill);
    background: color-mix(in srgb, var(--accent) 80%, transparent);
    pointer-events: none;
  }
  .zen .handle {
    top: calc(50% - 32px);
    right: 2px;
    left: auto;
    width: 4px;
    height: 64px;
  }
  .zen.left .handle {
    right: auto;
    left: 2px;
  }
  @keyframes drop {
    from { transform: translateY(-100%); }
  }
  /* Zen Mode: the same bars as a sidebar. Their parts become cells of one grid. */
  .zen {
    /* The gap around the panel, and which side of the bars it is on: they reach the window's edge. */
    --gap: 8px;
    --gap-left: 0px;
    --gap-right: var(--gap);
    --under-address: calc(80px + var(--gap));
    --pop-top: auto;
    --pop-right: calc(12px + var(--gap));
    --pop-bottom: calc(46px + var(--gap));
    --pop-origin: calc(100% - 14px) 100%;
    --nav-top: calc(42px + var(--gap));
    --nav-left: calc(100vw - 304px - var(--gap));
    --suggest-left: max(8px, 100vw - 528px);
    --suggest-width: min(520px, 100vw - 16px);
    --suggest-shift: none;
  }
  .zen.compact {
    --gap: 0px;
  }
  .zen.left {
    --gap-left: var(--gap);
    --gap-right: 0px;
    --pop-left: calc(12px + var(--gap));
    --pop-right: auto;
    --pop-origin: 14px 100%;
    --nav-left: calc(12px + var(--gap));
    --suggest-left: 8px;
  }
  .zen .bars {
    position: absolute;
    inset: 0 0 0 auto;
    width: calc(248px + var(--gap));
    box-sizing: border-box;
    padding: var(--gap) 0;
    display: grid;
    grid-template: 42px 34px auto auto minmax(0, 1fr) auto / auto minmax(0, 1fr);
    -webkit-app-region: drag;
  }
  .zen.left .bars {
    inset: 0 auto 0 0;
  }
  .zen:is(.popover, .compact) .bars {
    -webkit-app-region: no-drag;
  }
  .zen :is(.top, .toolbar) {
    display: contents;
  }
  .zen .controls {
    grid-area: 1 / 1;
    align-self: center;
    padding-left: calc(14px + var(--gap-left));
  }
  .zen .nav {
    grid-area: 1 / 2;
    align-self: center;
    justify-self: end;
    width: auto;
    padding-right: calc(8px + var(--gap-right));
  }
  .zen .controls.right {
    grid-area: 1 / 2;
    justify-self: end;
    padding: 0 calc(12px + var(--gap-right)) 0 0;
  }
  .zen .top:has(.controls.right) + .toolbar .nav {
    padding: 0 0 0 calc(8px + var(--gap-left));
  }
  .zen .top:has(.controls.right) + .toolbar .nav {
    grid-area: 1 / 1;
  }
  .zen .toolbar :global(.omnibox) {
    grid-area: 2 / 1 / auto / span 2;
    width: auto;
    margin: 0 calc(8px + var(--gap-right)) 0 calc(8px + var(--gap-left));
    align-self: center;
    justify-self: stretch;
  }
  /* The site popover has the count too, and here the address needs the room. */
  .zen :global(.blocked) {
    display: none;
  }
  .zen :global(.launcher) {
    grid-area: 3 / 1 / auto / span 2;
    margin: 8px calc(8px + var(--gap-right)) 2px calc(8px + var(--gap-left));
  }
  .zen :global(.bookmarks) {
    grid-area: 4 / 1 / auto / span 2;
    margin-top: 4px;
    padding: 0 calc(8px + var(--gap-right)) 0 calc(8px + var(--gap-left));
  }
  .zen :global(.strip) {
    grid-area: 5 / 1 / auto / span 2;
    margin-top: 4px;
  }
  .zen .right {
    grid-area: 6 / 1 / auto / span 2;
    flex-wrap: wrap;
    padding: 6px calc(8px + var(--gap-right)) 8px calc(8px + var(--gap-left));
  }
  .zen .right :global(.find) {
    order: -1;
    flex: 1 0 100%;
    box-sizing: border-box;
  }
  .zen .right :global(.find input) {
    flex: 1;
    min-width: 0;
  }
  .zen .prompt {
    position: absolute;
    top: 8px;
    left: 8px;
    right: 264px;
    margin: 0;
    box-sizing: border-box;
  }
  .zen.left .prompt {
    left: 264px;
    right: 8px;
  }
  .zen.compact .bars {
    border-radius: var(--radius-card) 0 0 var(--radius-card);
  }
  .zen.left.compact .bars {
    border-radius: 0 var(--radius-card) var(--radius-card) 0;
  }
  .zen.compact.peek .bars {
    animation-name: from-right;
  }
  .zen.left.compact.peek .bars {
    animation-name: from-left;
  }
  @keyframes from-right {
    from { transform: translateX(100%); }
  }
  @keyframes from-left {
    from { transform: translateX(-100%); }
  }
  .controls {
    display: flex;
    -webkit-app-region: no-drag;
  }
  .top .controls.right {
    order: 1;
  }
  .controls button {
    --lit: var(--surface-hover);
    position: relative;
    display: grid;
    place-items: center;
    padding: 0;
    border: 0;
    border-radius: var(--radius-pill);
    background: none;
    color: var(--text-muted);
    transition: background 0.12s, color 0.12s;
  }
  /* They can be hit from the edge of the window, like the tabs. */
  .controls button::after {
    content: '';
    position: absolute;
    inset: var(--reach) -1px;
  }
  .controls.left button:first-child::after {
    left: -12px;
  }
  .controls.right button:last-child::after {
    right: -12px;
  }
  .colours .close {
    --lit: #ff5f57;
  }
  .colours .minimize {
    --lit: #febc2e;
  }
  .colours .maximize {
    --lit: #28c840;
  }
  .icons {
    --reach: -7px;
    gap: 2px;
  }
  .icons button {
    width: 26px;
    height: 26px;
  }
  .icons button:hover {
    background: color-mix(in srgb, var(--lit) 28%, transparent);
    color: var(--text);
  }
  .icons:not(.colours) button:hover {
    background: var(--lit);
  }
  .dots {
    --reach: -14px;
    gap: 8px;
  }
  .dots button {
    width: 12px;
    height: 12px;
    background: var(--surface-active);
  }
  .dots button::after {
    inset-inline: -4px;
  }
  .dots button:hover {
    background: var(--lit);
  }
  .dots:not(.colours) button:hover {
    background: var(--text-muted);
  }
  .toolbar {
    height: 36px;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 0 12px;
  }
  .nav {
    display: flex;
    gap: 2px;
    width: 96px;
  }
  .right {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 6px;
    min-width: 96px;
  }
  .menu-btn {
    width: 28px;
    height: 28px;
    padding: 0;
    border: 0;
    border-radius: var(--radius-pill);
    background: none;
    color: var(--text);
    font-size: 17px;
  }
  .store {
    flex: none;
    height: 24px;
    padding: 0 12px;
    border: 0;
    border-radius: var(--radius-pill);
    background: var(--accent);
    color: var(--tint-solid);
    font: inherit;
    font-size: 12px;
    font-weight: 500;
  }
  .store:disabled {
    background: var(--surface);
    color: var(--text-muted);
  }
  .ext {
    position: relative;
    flex: none;
  }
  .ext img {
    display: block;
    width: 16px;
    height: 16px;
    margin: auto;
  }
  .count {
    position: absolute;
    right: 0;
    bottom: 1px;
    padding: 0 3px;
    border-radius: var(--radius-pill);
    background: var(--accent);
    color: white;
    font-size: 9px;
    line-height: 12px;
  }
  .prompt {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 30px;
    margin: 0 8px 8px;
    padding: 0 6px 0 14px;
    border: 1px solid var(--accent);
    border-radius: var(--radius-pill);
    background: var(--surface);
    font-size: 12px;
  }
  .prompt span {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .prompt b {
    font-weight: 500;
  }
  .prompt button {
    height: 22px;
    min-width: 22px;
    padding: 0 10px;
    border: 0;
    border-radius: var(--radius-pill);
    background: var(--surface);
    color: var(--text);
    font: inherit;
  }
  .prompt button:hover {
    background: var(--surface-hover);
  }
  .frame.private {
    --tint-base: var(--tint-private);
    --edge: var(--border-private);
  }
  .badge {
    padding: 3px 10px;
    border-radius: var(--radius-pill);
    background: var(--border-private);
    font-size: 11px;
  }
  .star.on {
    color: var(--accent);
  }
  .menu-btn:hover {
    background: var(--surface-hover);
  }
  .zoom {
    height: 24px;
    padding: 0 10px;
    border: 0;
    border-radius: var(--radius-pill);
    background: var(--surface);
    color: var(--text-muted);
    font: inherit;
    font-size: 11px;
  }
  .zoom:hover {
    background: var(--surface-hover);
  }
  .hist {
    position: fixed;
    top: var(--nav-top, 72px);
    left: var(--nav-left, 12px);
    max-height: calc(100vh - 84px);
    z-index: 10;
    width: 280px;
    padding: 5px;
    border: 1px solid var(--border);
    border-radius: var(--radius-card);
    background-color: var(--tint-solid);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
  }
  .hist button {
    display: block;
    width: 100%;
    padding: 6px 10px;
    overflow: hidden;
    border: 0;
    border-radius: 8px;
    background: none;
    color: var(--text);
    font: inherit;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .reload {
    left: var(--nav-left, 60px);
    width: 220px;
  }
  .reload button {
    display: flex;
    justify-content: space-between;
  }
  kbd {
    color: var(--text-muted);
    font: inherit;
    font-size: 11px;
  }
  .hist {
    transform-origin: top left;
    animation: pop 0.12s ease-out;
  }
  @keyframes pop {
    from { opacity: 0; transform: translateY(-4px) scale(0.97); }
  }
  .hist button:hover {
    background: var(--surface-hover);
  }
  .nav button {
    width: 28px;
    height: 28px;
    padding: 0;
    border: 0;
    border-radius: var(--radius-pill);
    background: none;
    color: var(--text);
    font-size: 17px;
    line-height: 1;
  }
  .nav button:hover:not(:disabled) { background: var(--surface-hover); }
  .nav button:disabled { color: var(--text-muted); opacity: 0.4; }
  .toolbar :global(.omnibox) { margin: 0 auto; }
</style>
