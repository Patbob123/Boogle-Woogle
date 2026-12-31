<script lang="ts">
import { GROUP_COLOURS, type TabGroup, type TabInfo } from '@boogle/protocol'
import { type Piece, planGroup, planTab, planTiles } from './drag'
import { frost } from './frost'
import { letGo, pressed } from './held'
import Icon from './Icon.svelte'
import { duration, grow, shrink, slide } from './motion'
import { type PresetTarget, presetAt } from './presets'
import { ui } from './ui.svelte'

let {
  tabs,
  activeId,
  vertical,
  groups,
  previews,
}: {
  tabs: TabInfo[]
  activeId: number | null
  vertical: boolean
  groups: TabGroup[]
  previews: boolean
} = $props()

let menuAt = $state<{ tab: TabInfo; x: number; y: number } | null>(null)
const menu = $derived(ui.popover === 'tabmenu' ? menuAt : null)

const pinned = $derived(tabs.filter((t) => t.pinned))
const active = $derived(tabs.find((t) => t.id === activeId))
const onScreen = (t: TabInfo) => t.id === activeId || t.id === active?.partner
const groupOf = (t: TabInfo) => groups.find((g) => g.id === t.group)
// A collapsed group still shows the tabs that are on screen.
const normal = $derived(tabs.filter((t) => !t.pinned && (!groupOf(t)?.collapsed || onScreen(t))))
/** Group names are drawn apart from the tabs, and put between them by their place in the row. */
const place = (t?: TabInfo) => (t ? tabs.indexOf(t) * 2 + 2 : 0)
const heads = $derived(
  groups.map((g) => {
    const own = tabs.filter((t) => t.group === g.id)
    return { ...g, size: own.length, order: place(own[0]) - 1 }
  }),
)

let editAt = $state<{ id: number; x: number; y: number } | null>(null)
const edited = $derived(
  ui.popover === 'groupmenu' ? groups.find((g) => g.id === editAt?.id) : undefined,
)
/** The tab a new group was asked for: once it is in one, that group wants a name. */
let naming = $state<{ tab: number; x: number; y: number } | null>(null)
$effect(() => {
  const group = tabs.find((t) => t.id === naming?.tab)?.group
  if (!naming || !group || !groups.some((g) => g.id === group)) return
  editAt = { id: group, x: naming.x, y: naming.y }
  naming = null
  ui.popover = 'groupmenu'
})
const focus = (e: HTMLInputElement) => {
  e.focus()
  e.select()
}
function editGroup(e: MouseEvent, id: number) {
  e.preventDefault()
  editAt = {
    id,
    x: Math.min(e.clientX, window.innerWidth - 240),
    y: Math.min(e.clientY + 6, window.innerHeight - 190),
  }
  ui.popover = 'groupmenu'
}
const act = window.boogle.tabAction

// The tabs a window starts with are simply there; only later ones animate.
let started = $state(false)
$effect(() => {
  if (tabs.length) started = true
})

// The highlight glides from the tab that was active to the one that is now.
let strip = $state<HTMLElement>()
let lastId: number | null = null
let last = { left: 0, top: 0, vertical: false }
$effect(() => {
  const id = activeId
  const tab = strip?.querySelector<HTMLElement>('.active')
  if (!tab || id === null) return
  const { offsetLeft: left, offsetTop: top } = tab
  if (lastId !== null && lastId !== id && last.vertical === vertical) {
    tab
      .querySelector('.pill')
      ?.animate(
        [
          { transform: `translate(${last.left - left}px, ${last.top - top}px)` },
          { transform: 'none' },
        ],
        {
          duration: duration(180),
          easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
        },
      )
  }
  if (vertical && lastId !== id) tab.scrollIntoView({ block: 'nearest' })
  lastId = id
  last = { left, top, vertical }
})

function onAuxClick(e: MouseEvent, t: TabInfo) {
  if (e.button === 1) {
    e.preventDefault()
    act({ type: 'close', id: t.id })
  }
}

function openMenu(e: MouseEvent, tab: TabInfo) {
  e.preventDefault()
  menuAt = {
    tab,
    x: Math.min(e.clientX, window.innerWidth - 210),
    y: Math.max(8, Math.min(e.clientY + 6, window.innerHeight - 360 - groups.length * 30)),
  }
  ui.popover = 'tabmenu'
}

// Dragging a tab or a group slides it along the row while the others make way. The new order is only
// asked for on release, so letting go where it came from, or Escape, changes nothing.
type Drag = {
  kind: 'tab' | 'group' | 'tile'
  id: number
  /** The order all of this was measured in. */
  order: string
  pieces: Piece[]
  boxes: DOMRect[]
  dx: number
  dy: number
}
const order = $derived(tabs.map((t) => `${t.id}:${t.group}`).join())
let held = $state.raw<Drag | null>(null)
/** Once the tabs are in their new order, the old measurements mean nothing. */
const drag = $derived(held?.order === order ? held : null)
let settling = $state(false)
let moved = false
let stop: (() => void) | null = null

const plan = $derived.by(() => {
  if (!drag || drag.kind === 'tile') return null
  const { pieces, id } = drag
  const mine = pieces.filter((p) => (drag.kind === 'tab' ? p.tab === id : p.group === id))
  // It stays in the row, however far the mouse goes.
  const low = (pieces[0]?.start ?? 0) - (mine[0]?.start ?? 0)
  const high = (pieces.at(-1)?.end ?? 0) - (mine.at(-1)?.end ?? 0)
  const delta = Math.max(low, Math.min(high, vertical ? drag.dy : drag.dx))
  return drag.kind === 'tab' ? planTab(pieces, id, delta) : planGroup(pieces, id, delta)
})
const tilePlan = $derived.by(() => {
  if (drag?.kind !== 'tile') return null
  const at = pinned.findIndex((t) => t.id === drag.id)
  const own = drag.boxes[at]
  const [first, last] = [drag.boxes[0], drag.boxes.at(-1)]
  if (!own || !first || !last) return null
  const right = Math.max(...drag.boxes.map((b) => b.right))
  const dx = Math.max(first.left - own.left, Math.min(right - own.right, drag.dx))
  const dy = Math.max(first.top - own.top, Math.min(last.bottom - own.bottom, drag.dy))
  return planTiles(drag.boxes, at, dx, dy)
})
function shifted(tab: number | null, group: number | null): string | null {
  const i =
    drag?.pieces.findIndex((p) => p.tab === tab && (tab !== null || p.group === group)) ?? -1
  const by = plan?.shift[i]
  return by ? `translate${vertical ? 'Y' : 'X'}(${by}px)` : null
}
function tileShifted(i: number): string | null {
  const by = tilePlan?.shift[i]
  return by && (by.x || by.y) ? `translate(${by.x}px, ${by.y}px)` : null
}
const lifted = (t: TabInfo) =>
  drag !== null && (drag.kind === 'group' ? t.group === drag.id : t.id === drag.id)
/** The group a tab is drawn in: the one being dragged already shows where it would end up. */
const drawnIn = (t: TabInfo) =>
  drag?.kind === 'tab' && t.id === drag.id && plan
    ? groups.find((g) => g.id === plan.group)
    : groupOf(t)

function measure(kind: Drag['kind'], id: number): Drag {
  const all = (selector: string) => [...(strip?.querySelectorAll<HTMLElement>(selector) ?? [])]
  const pieces = all('[data-tab],[data-group]').map((e): Piece => {
    const box = e.getBoundingClientRect()
    const tab = e.dataset.tab ? Number(e.dataset.tab) : null
    return {
      tab,
      group:
        tab === null ? Number(e.dataset.group) : (tabs.find((t) => t.id === tab)?.group ?? null),
      start: vertical ? box.top : box.left,
      end: vertical ? box.bottom : box.right,
    }
  })
  pieces.sort((a, b) => a.start - b.start)
  const boxes = all('.tile').map((e) => e.getBoundingClientRect())
  return { kind, id, order, pieces, boxes, dx: 0, dy: 0 }
}

/** From the press until the release, wherever that is. */
function hold(e: PointerEvent) {
  pressed(e)
  ui.holding = true
  const check = (e: Event) => {
    if (e.type === 'pointermove' && !letGo(e as PointerEvent)) return
    // An input that loses the keyboard says so too.
    if (e.type === 'blur' && e.target !== window) return
    ui.holding = false
    for (const type of ENDS) window.removeEventListener(type, check, true)
  }
  for (const type of ENDS) window.addEventListener(type, check, true)
}
const ENDS = ['pointermove', 'pointerup', 'pointercancel', 'blur']

function press(e: PointerEvent, kind: Drag['kind'], id: number) {
  moved = false
  if (e.button !== 0 || (e.target as HTMLElement).closest('.icon')) return
  stop?.()
  const from = { x: e.clientX, y: e.clientY }
  let at = from
  let scroll = 0
  let frame = 0
  const isPage = kind !== 'group' && /^https?:/.test(tabs.find((t) => t.id === id)?.url ?? '')
  const follow = () => {
    if (!held) return
    const scrolled = (strip?.scrollTop ?? 0) - scroll
    held = { ...held, dx: at.x - from.x, dy: at.y - from.y + scrolled }
  }
  // Holding it at the end of a long sidebar scrolls.
  const nearEdge = () => {
    frame = requestAnimationFrame(nearEdge)
    const box = strip?.getBoundingClientRect()
    if (!vertical || !strip || !box) return
    const step = at.y < box.top + 24 ? -6 : at.y > box.bottom - 24 ? 6 : 0
    const before = strip.scrollTop
    if (step) strip.scrollTop += step
    if (strip.scrollTop !== before) follow()
  }
  const move = (m: PointerEvent) => {
    if (!(m.buttons & 1)) return letGo(m) ? end(false) : undefined
    at = { x: m.clientX, y: m.clientY }
    if (!moved) {
      if (Math.hypot(at.x - from.x, at.y - from.y) < 5) return
      moved = true
      unrest()
      // The presets stay: things are dragged to them.
      if (ui.popover !== 'presets') ui.popover = null
      ui.moving = true
      if (vertical && isPage) ui.dragTab = id
      scroll = strip?.scrollTop ?? 0
      held = measure(kind, id)
      frame = requestAnimationFrame(nearEdge)
    }
    // Other tabs came, went or moved meanwhile.
    if (!drag) return end(false)
    follow()
    if (ui.popover === 'presets' && (isPage || kind === 'group'))
      ui.overPreset = presetAt(at.x, at.y)
    if (ui.dragTab !== null) {
      const over = document.elementFromPoint(at.x, at.y)?.closest('.launcher')
      const site = document.elementFromPoint(at.x, at.y)?.closest<HTMLElement>('[data-site]')
      ui.overLauncher = over ? { site: site ? Number(site.dataset.site) : null } : null
    }
  }
  const end = (commit: boolean) => {
    stop?.()
    if (!moved) return
    const { overLauncher, overPreset } = ui
    let waits = false
    if (commit && overPreset) toPreset(kind === 'group' ? 'group' : 'tab', id, overPreset)
    else if (commit) waits = overLauncher ? toLauncher(id, overLauncher.site) : release()
    if (ui.popover === 'presets') swallowClick()
    ui.moving = false
    ui.dragTab = ui.overLauncher = ui.overPreset = null
    // A new order is drawn when it arrives. Without one, everything glides back.
    if (!waits) settle()
    else setTimeout(() => held && !ui.moving && settle(), 300)
  }
  const up = () => end(true)
  const cancel = () => end(false)
  const key = (k: KeyboardEvent) => k.key === 'Escape' && end(false)
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
  window.addEventListener('pointercancel', cancel)
  window.addEventListener('blur', cancel)
  window.addEventListener('keydown', key)
  stop = () => {
    stop = null
    cancelAnimationFrame(frame)
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
    window.removeEventListener('pointercancel', cancel)
    window.removeEventListener('blur', cancel)
    window.removeEventListener('keydown', key)
  }
}
$effect(() => () => stop?.())

function settle() {
  held = null
  settling = true
  setTimeout(() => (settling = false), 180)
}
/** The release can count as a click on whatever holds both ends, which would close the presets. */
function swallowClick() {
  const swallow = (e: Event) => e.stopPropagation()
  window.addEventListener('click', swallow, true)
  setTimeout(() => {
    window.removeEventListener('click', swallow, true)
    moved = false
  })
}
function toPreset(type: 'tab' | 'group', id: number, { id: preset, before, group }: PresetTarget) {
  const from = { type, id }
  if (preset !== null) window.boogle.presetAction({ type: 'add', id: preset, from, before, group })
  else {
    const name = type === 'group' ? (groups.find((g) => g.id === id)?.name ?? '') : ''
    window.boogle.presetAction({ type: 'create', name, from })
  }
}
function toLauncher(tab: number, before: number | null): boolean {
  window.boogle.launcherAction({ type: 'add', tab, before })
  return false
}
/** Asks for the new order. False if it is the one there is. */
function release(): boolean {
  if (!drag) return false
  const { id, kind } = drag
  if (kind === 'tile') {
    const to = tilePlan?.to ?? 0
    const others = pinned.filter((t) => t.id !== id)
    if (pinned[to]?.id === id) return false
    act({ type: 'place', id, before: others[to]?.id ?? null, group: null })
    return true
  }
  if (!plan) return false
  const { next, group } = plan
  const mine = (t: TabInfo) => (kind === 'group' ? t.group === id : t.id === id)
  // In front of a group's label is in front of its first tab, also when that is folded away.
  const before =
    next && (next.tab ?? tabs.find((t) => t.group === next.group && !mine(t))?.id ?? null)
  const last = tabs.findLastIndex(mine)
  const same = (tabs[last + 1]?.id ?? null) === before
  if (kind === 'group') {
    if (same) return false
    act({ type: 'groupPlace', group: id, before })
    return true
  }
  if (same && tabs[last]?.group === group) return false
  act({ type: 'place', id, before, group })
  return true
}
/** The click that ends a drag is not a click. */
function clicked(run: () => void) {
  if (!moved) run()
  moved = false
}

// Resting on a tab shows its page. After the first one, the others show at once.
let previewTimer: ReturnType<typeof setTimeout> | undefined
let previewedAt = 0
function rest(e: PointerEvent, t: TabInfo) {
  if (!previews || ui.popover || ui.moving || e.buttons) return
  const node = e.currentTarget as HTMLElement
  clearTimeout(previewTimer)
  previewTimer = setTimeout(
    () => {
      if (ui.popover || !node.isConnected) return
      const { left, top } = node.getBoundingClientRect()
      ui.preview = { id: t.id, left, top }
    },
    Date.now() - previewedAt < 300 ? 0 : 450,
  )
}
function unrest() {
  clearTimeout(previewTimer)
  if (ui.preview) previewedAt = Date.now()
  ui.preview = null
}
$effect(() => {
  if (ui.popover) unrest()
})
$effect(() => {
  if (ui.preview && !tabs.some((t) => t.id === ui.preview?.id)) ui.preview = null
})

function item(fn: () => void) {
  fn()
  ui.popover = null
}
</script>


{#snippet face(t: TabInfo)}
  <span class="face" class:loading={t.loading}>
    {#if t.favicon}
      <img src={t.favicon} alt="" draggable="false" />
    {:else if !t.loading}
      <Icon name={/^https?:/.test(t.url) ? 'globe' : 'sun'} size={15} />
    {/if}
  </span>
{/snippet}

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="strip"
  class:vertical
  class:moving={drag !== null}
  class:settling
  bind:this={strip}
  onpointerenter={() => previews && window.boogle.takePictures()}
  onpointerdowncapture={(e) => {
    if (e.button === 0) hold(e)
    unrest()
  }}
  onwheel={unrest}
>
  {#each pinned as t, i (t.id)}
    <button
      class="tile"
      class:active={t.id === activeId}
      class:asleep={t.asleep}
      title={previews ? null : t.title}
      aria-label={t.title}
      class:lifted={lifted(t)}
      style:transform={tileShifted(i)}
      onpointerdown={(e) => press(e, 'tile', t.id)}
      onpointerenter={(e) => rest(e, t)}
      onpointerleave={unrest}
      onclick={() => clicked(() => act({ type: 'activate', id: t.id }))}
      onauxclick={(e) => onAuxClick(e, t)}
      oncontextmenu={(e) => openMenu(e, t)}
    >
      {#if t.id === activeId}<span class="pill"></span>{/if}
      {@render face(t)}
    </button>
  {/each}
  {#if pinned.length}<span class="gap"></span>{/if}
  {#each heads as g (g.id)}
    <button
      class="group"
      class:collapsed={g.collapsed}
      style:order={g.order}
      style:--group="var(--group-{g.colour})"
      aria-expanded={!g.collapsed}
      aria-label="Tab group {g.name || 'without a name'}"
      title={ui.moving ? null : `Click to ${g.collapsed ? 'open' : 'fold'}, drag to move, right click to edit`}
      data-group={g.id}
      class:lifted={drag?.kind === 'group' && drag.id === g.id}
      class:joining={drag?.kind === 'tab' && plan?.group === g.id}
      style:transform={shifted(null, g.id)}
      onpointerdown={(e) => press(e, 'group', g.id)}
      onclick={() => clicked(() => act({ type: 'groupEdit', group: g.id, collapsed: !g.collapsed }))}
      oncontextmenu={(e) => editGroup(e, g.id)}
    >
      <span class="chip"><Icon name="down" size={11} />{#if g.name}<span class="title">{g.name}</span>{/if}{#if g.collapsed}<small>{g.size}</small>{/if}</span>
    </button>
  {/each}
  {#each normal as t (t.id)}
    <!-- svelte-ignore a11y_click_events_have_key_events -->
    <div
      class="tab"
      class:active={t.id === activeId}
      class:beside={t.id === active?.partner}
      class:grouped={!!drawnIn(t)}
      style:order={place(t)}
      style:--group={drawnIn(t) ? `var(--group-${drawnIn(t)?.colour})` : null}
      class:asleep={t.asleep}
      role="tab"
      tabindex="-1"
      aria-selected={t.id === activeId}
      title={previews ? null : t.title || t.url}
      in:grow={{ vertical, skip: !started }}
      out:shrink={{ vertical }}
      animate:slide
      data-tab={t.id}
      class:lifted={lifted(t)}
      style:transform={shifted(t.id, null)}
      onpointerdown={(e) => press(e, 'tab', t.id)}
      onpointerenter={(e) => rest(e, t)}
      onpointerleave={unrest}
      onmousedown={(e) => e.button === 0 && ui.popover !== 'presets' && act({ type: 'activate', id: t.id })}
      onclick={() => {
        // Going to a tab closes the presets, so while they show, a press may still become a drag to them.
        if (ui.popover === 'presets') clicked(() => act({ type: 'activate', id: t.id }))
      }}
      onauxclick={(e) => onAuxClick(e, t)}
      oncontextmenu={(e) => openMenu(e, t)}
    >
      {#if t.id === activeId}<span class="pill"></span>{/if}
      {@render face(t)}
      {#if t.partner !== null}<span class="half" title="In split view"><Icon name="split" size={12} /></span>{/if}
      <span class="title">{t.title || (t.url ? t.url : 'New tab')}</span>
      {#if t.audible || t.muted}
        <button
          class="icon"
          aria-label={t.muted ? 'Unmute tab' : 'Mute tab'}
          onmousedown={(e) => e.stopPropagation()}
          onclick={() => act({ type: 'mute', id: t.id, muted: !t.muted })}
        >{t.muted ? '🔇' : '🔊'}</button>
      {/if}
      <button
        class="icon close"
        aria-label="Close tab"
        onmousedown={(e) => e.stopPropagation()}
        onclick={() => act({ type: 'close', id: t.id })}
      ><Icon name="close" size={12} /></button>
    </div>
  {/each}
  <button class="new" aria-label="New tab" onclick={() => act({ type: 'new' })}><Icon name="plus" />{#if vertical}<span>New tab</span>{/if}</button>
</div>

{#if menu}
  {@const m = menu}
  <div class="menu" use:frost style:left="{m.x}px" style:top="{m.y}px" role="menu">
    <button role="menuitem" onclick={() => item(() => act({ type: 'pin', id: m.tab.id, pinned: !m.tab.pinned }))}>{m.tab.pinned ? 'Unpin tab' : 'Pin tab'}</button>
    {#if vertical && /^https?:/.test(m.tab.url)}
      <button role="menuitem" onclick={() => item(() => window.boogle.launcherAction({ type: 'add', tab: m.tab.id }))}>Add to launcher</button>
    {/if}
    <button role="menuitem" onclick={() => item(() => act({ type: 'duplicate', id: m.tab.id }))}>Duplicate</button>
    <button role="menuitem" onclick={() => item(() => act({ type: 'mute', id: m.tab.id, muted: !m.tab.muted }))}>{m.tab.muted ? 'Unmute tab' : 'Mute tab'}</button>
    <hr />
    {#if m.tab.partner !== null}
      <button role="menuitem" onclick={() => item(() => act({ type: 'swapSides', id: m.tab.id }))}>Swap sides</button>
      <button role="menuitem" onclick={() => item(() => act({ type: 'unsplit', id: m.tab.id }))}>Leave split view</button>
    {:else}
      <button role="menuitem" onclick={() => item(() => act({ type: 'split', id: m.tab.id }))}>{m.tab.id === activeId ? 'Split with a new tab' : 'Open in split view'}</button>
    {/if}
    <hr />
    <button role="menuitem" onclick={() => item(() => {
      naming = { tab: m.tab.id, x: Math.min(m.x, window.innerWidth - 240), y: Math.min(m.y, window.innerHeight - 190) }
      act({ type: 'groupNew', id: m.tab.id })
    })}>New group</button>
    {#each groups.filter((g) => g.id !== m.tab.group) as g (g.id)}
      <button role="menuitem" class="to" style:--group="var(--group-{g.colour})" onclick={() => item(() => act({ type: 'groupTab', id: m.tab.id, group: g.id }))}>Move to {g.name || 'group'}</button>
    {/each}
    {#if m.tab.group !== null}
      <button role="menuitem" onclick={() => item(() => act({ type: 'groupTab', id: m.tab.id, group: null }))}>Remove from group</button>
    {/if}
    <hr />
    <button role="menuitem" onclick={() => item(() => act({ type: 'closeOthers', id: m.tab.id }))}>Close other tabs</button>
    <button role="menuitem" onclick={() => item(() => act({ type: 'close', id: m.tab.id }))}>Close</button>
  </div>
{/if}

{#if edited && editAt}
  {@const g = edited}
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_interactive_supports_focus -->
  <div class="menu edit" use:frost style:left="{editAt.x}px" style:top="{editAt.y}px" role="dialog" aria-label="Tab group" onclick={(e) => e.stopPropagation()}>
    <input
      type="text"
      aria-label="Group name"
      placeholder="Name this group"
      maxlength="60"
      spellcheck="false"
      value={g.name}
      use:focus
      oninput={(e) => act({ type: 'groupEdit', group: g.id, name: e.currentTarget.value })}
      onkeydown={(e) => e.key === 'Enter' && (ui.popover = null)}
    />
    <div class="colours" role="radiogroup" aria-label="Colour">
      {#each GROUP_COLOURS as c (c)}
        <button role="radio" aria-checked={c === g.colour} aria-label={c} title={c} style:--group="var(--group-{c})" onclick={() => act({ type: 'groupEdit', group: g.id, colour: c })}></button>
      {/each}
    </div>
    <button onclick={() => item(() => act({ type: 'ungroup', group: g.id }))}>Ungroup tabs</button>
    <button onclick={() => item(() => act({ type: 'groupClose', group: g.id }))}>Close group and its tabs</button>
  </div>
{/if}

<style>
  /*
   * Tabs are as high as the bar and touch each other; what shows of them is drawn inset (.pill and
   * ::before). So with the mouse against the top of the screen, you are always on one.
   */
  .strip {
    --shape: 6px 2px;
    display: flex;
    align-self: stretch;
    min-width: 0;
    flex: 1;
    /* However many tabs there are, some bar stays free to drag the window by. */
    padding-right: 40px;
  }
  .tab,
  .tile,
  .new {
    position: relative;
    height: 100%;
    border: 0;
    background: none;
    color: var(--text-muted);
    font: inherit;
    cursor: default;
    -webkit-app-region: no-drag;
    transition: color 0.1s;
  }
  .tab {
    display: flex;
    align-items: center;
    gap: 7px;
    flex: 0 1 204px;
    min-width: 48px;
    padding: 0 10px 0 13px;
  }
  .tile {
    width: 32px;
    flex: none;
    display: grid;
    place-items: center;
    padding: 0;
  }
  :is(.tab, .tile, .new)::before {
    content: '';
    position: absolute;
    inset: var(--shape);
    border-radius: var(--radius-pill);
    transition: background 0.1s;
  }
  :is(.tab, .tile, .new):not(.active):hover::before {
    background: var(--surface);
  }
  .active {
    color: var(--text);
  }
  /* A line between two tabs, unless one of them has a shape of its own. */
  .tab + :is(.tab, .new)::after {
    content: '';
    position: absolute;
    top: calc(50% - 7px);
    left: -0.5px;
    width: 1px;
    height: 14px;
    background: color-mix(in srgb, var(--text) 22%, transparent);
    transition: opacity 0.1s;
  }
  .tab:is(.active, :hover) + :is(.tab, .new)::after,
  :is(.tab, .new):is(.active, :hover)::after {
    opacity: 0;
  }
  .pill {
    position: absolute;
    inset: var(--shape);
    border-radius: var(--radius-pill);
    background: var(--surface-active);
    box-shadow: 0 1px 4px rgba(0, 0, 0, 0.18);
  }
  .tab > :not(.pill),
  .tile > :not(.pill) {
    position: relative;
  }
  /* While one is dragged: it is on top and solid, and the others slide out of its way. */
  .moving :is(.tab, .tile, .group):not(.lifted),
  .settling :is(.tab, .tile, .group) {
    transition: transform 0.16s cubic-bezier(0.2, 0.8, 0.2, 1);
  }
  .lifted {
    z-index: 5;
  }
  .moving .tab::after,
  .moving .new::after {
    opacity: 0;
  }
  .lifted:is(.tab, .tile)::before {
    background: color-mix(in srgb, var(--group, var(--text)) 18%, var(--tint-solid));
  }
  .lifted .pill {
    background: color-mix(in srgb, var(--group, var(--text)) 30%, var(--tint-solid));
    box-shadow: 0 2px 10px rgba(0, 0, 0, 0.35);
  }
  .lifted .chip {
    background: color-mix(in srgb, var(--group) 42%, var(--tint-solid));
  }
  .joining .chip {
    background: color-mix(in srgb, var(--group) 55%, transparent);
    border-color: var(--group);
  }
  .asleep > :is(.face, .title) {
    opacity: 0.55;
  }
  .gap {
    width: 6px;
    flex: none;
  }
  .title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .face {
    flex: none;
    display: grid;
    place-items: center;
    width: 16px;
    height: 16px;
  }
  img {
    width: 16px;
    height: 16px;
    border-radius: 4px;
    object-fit: contain;
    transition: transform 0.15s;
  }
  /* While loading, a ring turns around the icon, or on its own until there is one. */
  .loading img {
    transform: scale(0.65);
    border-radius: 50%;
  }
  .loading::after {
    content: '';
    position: absolute;
    inset: -1px;
    border: 1.5px solid var(--border);
    border-top-color: var(--accent);
    border-radius: 50%;
    animation: spin 0.7s linear infinite;
  }
  @keyframes spin {
    to { transform: rotate(360deg); }
  }
  .icon {
    flex: none;
    width: 18px;
    height: 18px;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: none;
    color: inherit;
    font-size: 11px;
    line-height: 18px;
  }
  .icon:hover {
    background: var(--surface-hover);
  }
  .close {
    display: none;
  }
  .tab:hover .close,
  .tab.active .close {
    display: block;
  }
  .new {
    width: 32px;
    padding: 0;
    flex: none;
    font-size: 17px;
  }
  .new {
    order: 9999;
  }
  .beside {
    color: var(--text);
  }
  .beside:not(:hover)::before {
    background: var(--surface);
  }
  .half {
    flex: none;
    opacity: 0.7;
  }
  .grouped:not(.lifted)::before {
    background: color-mix(in srgb, var(--group) 15%, transparent);
  }
  .grouped:not(.active, .lifted):hover::before {
    background: color-mix(in srgb, var(--group) 26%, transparent);
  }
  .grouped:not(.lifted) .pill {
    background: color-mix(in srgb, var(--group) 38%, transparent);
  }
  .grouped::after {
    display: none;
  }
  .group {
    position: relative;
    flex: none;
    height: 100%;
    max-width: 160px;
    padding: 0 3px;
    border: 0;
    background: none;
    color: var(--text);
    font: inherit;
    font-size: 12px;
    cursor: default;
    -webkit-app-region: no-drag;
  }
  .chip {
    display: flex;
    align-items: center;
    gap: 5px;
    height: 24px;
    padding: 0 9px 0 7px;
    border: 1px solid color-mix(in srgb, var(--group) 60%, transparent);
    border-radius: var(--radius-pill);
    background: color-mix(in srgb, var(--group) 28%, transparent);
    transition: background 0.12s;
  }
  .group:hover .chip {
    background: color-mix(in srgb, var(--group) 42%, transparent);
  }
  .chip :global(svg) {
    margin: 0;
    transition: transform 0.16s;
  }
  .collapsed .chip :global(svg) {
    transform: rotate(-90deg);
  }
  .chip small {
    opacity: 0.7;
  }
  .edit {
    width: 212px;
  }
  .edit input {
    width: 100%;
    height: 28px;
    box-sizing: border-box;
    padding: 0 10px;
    border: 1px solid var(--border);
    border-radius: var(--radius-pill);
    outline: none;
    background: var(--surface);
    color: var(--text);
    font: inherit;
  }
  .edit input:focus {
    border-color: var(--accent);
  }
  .colours {
    display: flex;
    justify-content: space-between;
    padding: 9px 6px;
  }
  .menu .colours button,
  .menu .colours button:hover {
    width: 18px;
    height: 18px;
    padding: 0;
    border-radius: 50%;
    background: var(--group);
  }
  .menu .colours button[aria-checked='true'] {
    outline: 2px solid var(--text);
    outline-offset: 2px;
  }
  .to::before {
    content: '';
    display: inline-block;
    width: 8px;
    height: 8px;
    margin-right: 8px;
    border-radius: 50%;
    background: var(--group);
  }
  .menu hr {
    margin: 4px 6px;
    border: 0;
    border-top: 1px solid var(--border);
  }
  /* In Zen Mode's sidebar: pinned tabs as a grid of tiles, the others as rows below it. Rows are as wide
     as the sidebar, so the side edge of the screen is always on one. */
  .vertical {
    /* The rows reach the window's edge, past the panel they are drawn on. */
    --shape: 2px calc(8px + var(--gap-right)) 2px calc(8px + var(--gap-left));
    position: relative;
    flex-wrap: wrap;
    align-content: flex-start;
    padding: 0 var(--gap-right) 0 var(--gap-left);
    overflow: hidden auto;
    scrollbar-width: none;
  }
  .vertical :is(.tab, .new) {
    flex: 0 0 calc(100% + var(--gap));
    height: 36px;
    box-sizing: border-box;
    margin: 0 calc(-1 * var(--gap-right)) 0 calc(-1 * var(--gap-left));
    padding: 0 calc(14px + var(--gap-right)) 0 calc(19px + var(--gap-left));
  }
  .vertical :is(.tab, .new, .tile)::before,
  .vertical .pill {
    border-radius: 10px;
  }
  .vertical .group {
    flex: 0 0 100%;
    max-width: none;
    height: 34px;
    padding: 2px 8px;
  }
  .vertical .chip {
    height: 100%;
    box-sizing: border-box;
    border-radius: 10px;
  }
  .vertical .chip .title {
    text-align: left;
  }
  .vertical .grouped {
    padding-left: calc(27px + var(--gap-left));
  }
  .vertical .tile {
    --shape: 3px;
    flex: 1 0 46px;
    max-width: 78px;
    height: 44px;
  }
  .vertical .tile::before {
    background: var(--surface);
  }
  .vertical .tile:first-child {
    margin-left: 5px;
  }
  .vertical .gap {
    flex-basis: 100%;
    height: 8px;
  }
  .vertical .new {
    display: flex;
    align-items: center;
    gap: 7px;
    font-size: inherit;
  }
  .vertical .new > :global(svg) {
    margin: 0;
  }
  .vertical :is(.tab, .new)::after {
    display: none;
  }
  .menu {
    position: fixed;
    z-index: 10;
    min-width: 160px;
    padding: 5px;
    border: 1px solid var(--border);
    border-radius: var(--radius-card);
    background-color: var(--tint-solid);
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
    -webkit-app-region: no-drag;
  }
  .menu button {
    display: block;
    width: 100%;
    padding: 6px 10px;
    border: 0;
    border-radius: 8px;
    background: none;
    color: var(--text);
    font: inherit;
    text-align: left;
  }
  .menu button:hover {
    background: var(--surface-hover);
  }
</style>
