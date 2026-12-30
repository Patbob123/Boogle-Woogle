import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, type BaseWindow, ClipboardItem, clipboard, dialog, type WebContents } from 'electron'
import { z } from 'zod'
import { fileName } from './print'

/** Apart from the page's own scripts, so they can't change what is picked. */
const WORLD = 991
/** What Chromium can draw in one piece, in device pixels. */
const MAX_SIDE = 16_384

const Picked = z
  .object({
    action: z.enum(['copy', 'save']),
    x: z.number().finite(),
    y: z.number().finite(),
    width: z.number().positive().finite(),
    height: z.number().positive().finite(),
  })
  .nullable()

export interface PickerColours {
  accent: string
  background: string
  text: string
}

const run = (wc: WebContents, code: string) =>
  wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code }], true)

/**
 * Lets the user point at an element, then choose what to do with it. It covers the page, so nothing in the
 * page is clicked. The answer is in CSS pixels, from the top left of the document.
 */
const picker = (
  colours: PickerColours,
  at?: { x: number; y: number },
) => `new Promise((resolve) => {
  globalThis.boogleStop?.()
  const colours = ${JSON.stringify(colours)}, at = ${JSON.stringify(at ?? null)}
  const host = document.createElement('div')
  const root = host.attachShadow({ mode: 'closed' })
  const make = (tag, css, text = '') => {
    const e = document.createElement(tag)
    e.style.cssText = css
    e.textContent = text
    return e
  }
  host.style.cssText = 'all: initial; position: fixed; inset: 0; width: auto; height: auto; margin: 0; padding: 0; border: 0; background: none; overflow: hidden; z-index: 2147483647; cursor: crosshair'
  const box = make('div', 'position: absolute; box-sizing: border-box; border: 2px solid; border-radius: 4px; pointer-events: none; transition: all .08s ease-out; box-shadow: 0 0 0 200vmax rgb(0 0 0 / .35)')
  box.style.borderColor = colours.accent
  const bar = make('div', 'position: absolute; display: flex; align-items: center; gap: 4px; padding: 5px; border-radius: 999px; font: 13px system-ui, sans-serif; white-space: nowrap; cursor: default; box-shadow: 0 6px 20px rgb(0 0 0 / .4)')
  bar.style.background = colours.background
  bar.style.color = colours.text
  root.append(box, bar)
  let current = null, inner = [], chosen = false

  const finish = (action) => {
    const r = current?.getBoundingClientRect()
    window.removeEventListener('keydown', onKey, true)
    window.removeEventListener('scroll', draw, true)
    window.removeEventListener('resize', draw)
    host.remove()
    delete globalThis.boogleStop
    const answer = action && r ? { action, x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height } : null
    // Two frames, so the picker itself is gone from the page before it is drawn.
    requestAnimationFrame(() => requestAnimationFrame(() => resolve(answer)))
  }
  const under = (x, y) => {
    host.style.pointerEvents = 'none'
    const e = document.elementFromPoint(x, y)
    host.style.pointerEvents = ''
    return e
  }
  function draw() {
    if (!current) return
    const r = current.getBoundingClientRect()
    Object.assign(box.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' })
    const w = bar.offsetWidth, h = bar.offsetHeight
    const below = r.bottom + 8 + h < innerHeight ? r.bottom + 8 : Math.max(8, Math.min(r.top - h - 8, innerHeight - h - 8))
    bar.style.left = (chosen ? Math.max(8, Math.min(r.left, innerWidth - w - 8)) : (innerWidth - w) / 2) + 'px'
    bar.style.top = (chosen ? below : innerHeight - h - 16) + 'px'
  }
  const point = (e) => {
    if (!e || e === current) return
    current = e
    inner = []
    draw()
  }
  const button = (label, action, strong) => {
    const b = make('button', 'all: unset; padding: 5px 13px; border-radius: 999px; cursor: pointer', label)
    if (strong) Object.assign(b.style, { background: colours.accent, color: colours.background })
    b.addEventListener('click', () => finish(action))
    return b
  }
  const hint = () => bar.replaceChildren(make('span', 'padding: 5px 12px', 'Click what you want in the picture. ↑ takes in more, Esc cancels.'))
  const choose = () => {
    if (!current) return
    chosen = true
    bar.replaceChildren(button('Copy', 'copy', true), button('Save…', 'save'), button('Cancel', null))
    draw()
  }
  function onKey(e) {
    const used = { Escape: () => finish(null), Enter: () => (chosen ? finish('copy') : choose()),
      ArrowUp: () => { if (current?.parentElement) { inner.push(current); current = current.parentElement; draw() } },
      ArrowDown: () => { if (inner.length) { current = inner.pop(); draw() } } }[e.key]
    if (!used) return
    e.preventDefault()
    e.stopImmediatePropagation()
    used()
  }
  host.addEventListener('mousemove', (e) => { if (!chosen) point(under(e.clientX, e.clientY)) })
  bar.addEventListener('mousemove', (e) => e.stopPropagation())
  bar.addEventListener('click', (e) => e.stopPropagation())
  // Clicking elsewhere after choosing starts over from there.
  host.addEventListener('click', (e) => { if (e.isTrusted) { point(under(e.clientX, e.clientY)); choose() } })
  host.addEventListener('contextmenu', (e) => { e.preventDefault(); finish(null) })
  window.addEventListener('keydown', onKey, true)
  window.addEventListener('scroll', draw, true)
  window.addEventListener('resize', draw)
  globalThis.boogleStop = () => finish(null)
  document.documentElement.append(host)
  // Above the page's own menus and dialogs too.
  host.popover = 'manual'
  host.showPopover()
  hint()
  point(document.body)
  if (at) { point(under(at.x, at.y)); choose() }
  draw()
})`

const copied = (colours: PickerColours) => `(() => {
  const e = document.createElement('div')
  e.textContent = 'Picture copied'
  e.style.cssText = 'all: initial; position: fixed; inset: auto auto 20px 50%; translate: -50% 0; padding: 9px 18px; border: 0; border-radius: 999px; font: 13px system-ui, sans-serif; pointer-events: none; z-index: 2147483647'
  e.style.background = ${JSON.stringify(colours.background)}
  e.style.color = ${JSON.stringify(colours.text)}
  document.documentElement.append(e)
  setTimeout(() => e.remove(), 1600)
})()`

/** Draws a part of the page, also what is scrolled out of view. */
async function capture(
  wc: WebContents,
  r: { x: number; y: number; width: number; height: number },
): Promise<Buffer> {
  const zoom = wc.getZoomFactor()
  const density = Number(await run(wc, 'devicePixelRatio')) || 1
  const longest = MAX_SIDE / density
  const clip = {
    x: r.x * zoom,
    y: r.y * zoom,
    width: Math.min(r.width, longest) * zoom,
    height: Math.min(r.height, longest) * zoom,
    scale: 1,
  }
  const attached = wc.debugger.isAttached()
  if (!attached) wc.debugger.attach('1.3')
  try {
    const { data } = await wc.debugger.sendCommand('Page.captureScreenshot', {
      format: 'png',
      clip,
      captureBeyondViewport: true,
    })
    return Buffer.from(data, 'base64')
  } finally {
    if (!attached && !wc.isDestroyed()) wc.debugger.detach()
  }
}

/** `at` is where the user already pointed, in the view's pixels. */
export async function screenshot(
  wc: WebContents,
  win: BaseWindow,
  colours: PickerColours,
  at?: { x: number; y: number },
): Promise<void> {
  const zoom = wc.getZoomFactor()
  const title = wc.getTitle()
  wc.focus()
  try {
    // Going to another page ends it, as does an element without a size.
    const answer = await run(wc, picker(colours, at && { x: at.x / zoom, y: at.y / zoom })).catch(
      () => null,
    )
    const picked = Picked.safeParse(answer).data
    if (!picked || wc.isDestroyed()) return
    const png = await capture(wc, picked)
    if (picked.action === 'copy') {
      const image = new Blob([new Uint8Array(png)], { type: 'image/png' })
      await clipboard.write([new ClipboardItem({ 'image/png': image })])
      await run(wc, copied(colours))
      return
    }
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: 'Save picture',
      defaultPath: join(app.getPath('downloads'), fileName(title, 'png')),
      filters: [{ name: 'PNG picture', extensions: ['png'] }],
    })
    if (!canceled && filePath) await writeFile(filePath, png)
  } catch (e) {
    // The page went away while it was being picked from: nothing to report.
    if (wc.isDestroyed()) return
    dialog.showErrorBox('Could not take the picture', e instanceof Error ? e.message : String(e))
  }
}
