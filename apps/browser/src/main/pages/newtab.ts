import { createHash } from 'node:crypto'
import type { SearchEngineId } from '@boogle/protocol'
import { SCENE, SCENE_VARS, SUN_BESIDE, skyOpacity } from '../../scene'
import { INSET, SIDEBAR_WIDTH, type Side } from '../layout'
import type { BlockCounts } from '../net/block-stats'
import { SEARCH_ENGINES } from '../url'
import { esc } from './shell'

const time = (d: Date) => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
const date = (d: Date) =>
  d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })

/** Parts in front of an address that say nothing about which site it is. */
const GENERIC = /^(www?\d*|m|mobile|app|web|home|my|[a-z]{2})$/

/** A short name for a site without a title: "Drive" for drive.google.com, "Twitch" for www.twitch.tv. */
export function siteName(url: string): string {
  const { hostname, host } = new URL(url)
  // Numbers and names without a dot are addresses on the local network.
  if (/^[\d.]+$|^\[/.test(hostname) || !hostname.includes('.')) return host
  const parts = hostname.split('.')
  while (parts.length > 2 && GENERIC.test(parts[0] ?? '')) parts.shift()
  const name = parts[0] ?? hostname
  return name.charAt(0).toUpperCase() + name.slice(1)
}

/** Keeps the clock going. The page is served with the right time, so nothing jumps when this starts. */
const CLOCK = `
const time = document.getElementById('time'), date = document.getElementById('date')
function tick() {
  const d = new Date()
  time.textContent = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
  date.textContent = d.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })
  setTimeout(tick, 60000 - (d.getTime() % 60000))
}
tick()
`

/** The memory card. It asks main with the page's token, and shows titles as text, never as HTML. */
const MEMORY = `
const $ = (id) => document.getElementById(id), card = $('memory'), panel = $('cleaner')
const ask = (action, more) => fetch('boogle://newtab/', { method: 'POST',
  body: new URLSearchParams({ token: card.dataset.token, action, ...more }) }).then((r) => r.json())
const RANK = { min: 0, med: 1, max: 2 }
const level = () => document.querySelector('[name=level]:checked').value
let info = null, timer
function el(tag, text, className) {
  const e = document.createElement(tag)
  e.textContent = text
  if (className) e.className = className
  return e
}
function draw() {
  $('used').textContent = info.used
  $('of').textContent = 'of ' + info.computer + ' memory'
  $('ring').style.strokeDasharray = info.share * 100 + ' 100'
  if (!panel.matches(':popover-open')) return
  // The rows stay the same elements, or a click could fall between two of them.
  const list = $('tabs')
  while (list.children.length > info.tabs.length) list.lastChild.remove()
  info.tabs.forEach((t, i) => {
    let row = list.children[i]
    if (!row) {
      row = el('button', '', 'row')
      row.append(document.createElement('img'), el('span', ''), el('small', ''))
      row.onclick = () => ask('memory.tab', { id: row.dataset.id })
      list.append(row)
    }
    const [icon, title, size] = row.children
    row.dataset.id = t.id
    if (icon.getAttribute('src') !== t.icon) t.icon ? (icon.src = t.icon) : icon.removeAttribute('src')
    title.textContent = t.title
    size.textContent = t.size
  })
  if (!info.parts) return
  $('parts').replaceChildren(...info.parts.map((p) => {
    const on = RANK[p.level] <= RANK[level()]
    const li = el('li', '', on ? '' : 'off')
    li.append(el('span', p.name), el('small', on ? p.size : 'kept'))
    return li
  }))
  $('warn').hidden = level() !== 'max'
}
async function refresh() {
  clearTimeout(timer)
  if (document.hidden) return
  const all = panel.matches(':popover-open')
  try {
    info = { ...(all && info), ...(await ask('memory.info', all ? { all: 'on' } : {})) }
    draw()
  } catch {}
  clearTimeout(timer)
  timer = setTimeout(refresh, all ? 2000 : 5000)
}
async function run(button, out, action, more) {
  button.disabled = true
  out.textContent = ''
  try {
    out.textContent = (await ask(action, more)).said
    await refresh()
  } catch {
    out.textContent = 'Something went wrong.'
  }
  button.disabled = false
}
$('sleep').onclick = (e) => run(e.currentTarget, $('said'), 'memory.sleep')
$('clean').onclick = (e) => run(e.currentTarget, $('cleaned'), 'memory.clean', { level: level() })
for (const l of document.querySelectorAll('[name=level]')) l.onchange = () => info && draw()
panel.addEventListener('toggle', (e) => { if (e.newState === 'open') { $('cleaned').textContent = ''; refresh() } })
// Measuring keeps boogle busy for a moment, so the page is drawn first.
const later = () => { clearTimeout(timer); timer = setTimeout(refresh, 250) }
document.addEventListener('visibilitychange', later)
later()
`

const hash = (script: string) => `'sha256-${createHash('sha256').update(script).digest('base64')}'`

/** The clock and the memory card are the only scripts the page may run. */
export const newTabCsp = (engine: SearchEngineId, memory: boolean): string =>
  `default-src 'none'; style-src 'unsafe-inline'; script-src ${hash(CLOCK)}${memory ? ` ${hash(MEMORY)}; connect-src boogle://newtab` : ''}; img-src data:; form-action ${new URL(SEARCH_ENGINES[engine].action).origin}; base-uri 'none'; frame-ancestors 'none'`

const STYLE = `
  :root{${SCENE_VARS}
    --glass:color-mix(in srgb,var(--bg) 50%,transparent);--glass-hover:color-mix(in srgb,var(--bg) 75%,transparent);
    --border:color-mix(in srgb,var(--text) 14%,transparent)}
  html,body{height:100%;margin:0}
  body{display:grid;grid-template-rows:1fr auto;color:var(--text);font:15px system-ui,sans-serif}
  .scene{position:fixed;inset:0;width:100%;height:100%;z-index:-1}
  main{align-self:center;justify-self:center;width:min(440px,86vw);padding:24px 0 12px;text-align:center}
  #time{font-size:clamp(56px,13vh,104px);font-weight:300;line-height:1;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
  #date{margin:10px 0 30px;opacity:.8}
  input{width:100%;box-sizing:border-box;height:46px;padding:0 22px;border:1px solid var(--border);
    border-radius:999px;background:var(--glass);color:inherit;font:inherit;outline:none}
  input:focus{border-color:var(--accent)}
  input::placeholder{color:var(--text);opacity:.6}
  nav{display:flex;flex-wrap:wrap;justify-content:center;gap:10px;margin-top:22px}
  .tile{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;box-sizing:border-box;
    width:calc((100% - 30px)/4);aspect-ratio:1;padding:8px;border:1px solid var(--border);border-radius:18px;
    background:var(--glass);color:inherit;font-size:12px;text-decoration:none}
  .tile:hover{background:var(--glass-hover)}
  .tile:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
  .tile :is(img,i){width:32px;height:32px;border-radius:8px;object-fit:contain}
  .tile i{background:color-mix(in srgb,var(--text) 14%,transparent);font:600 16px/32px system-ui,sans-serif}
  .tile i::before{content:attr(data-letter)}
  .tile span{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  footer{display:flex;flex-wrap:wrap;align-items:end;justify-content:space-between;gap:16px;padding:0 20px 20px}
  dl{display:flex;gap:28px;margin:0 0 0 auto;text-align:center}
  dl div{display:flex;flex-direction:column-reverse}
  dt{font-size:12px;opacity:.8}
  dd{margin:0;font-size:24px;font-variant-numeric:tabular-nums}
  @media (max-width:700px){footer{justify-content:center}dl{margin:0}}
  @media (max-height:560px),(max-width:700px) and (max-height:780px){footer{display:none}}
`

const MEMORY_STYLE = `
  button{border:0;border-radius:999px;background:color-mix(in srgb,var(--text) 10%,transparent);color:inherit;font:inherit;font-size:13px;height:32px;padding:0 14px}
  button:not(:disabled):hover{background:color-mix(in srgb,var(--text) 18%,transparent)}
  button:disabled{opacity:.6}
  :is(button,[name=level]):focus-visible{outline:2px solid var(--accent);outline-offset:1px}
  small{font-size:12px;opacity:.75;font-variant-numeric:tabular-nums}
  #memory{display:flex;flex-wrap:wrap;align-items:center;gap:10px 8px;box-sizing:border-box;width:300px;padding:12px 14px;border:1px solid var(--border);
    border-radius:20px;background:var(--glass);text-align:left}
  #memory svg{width:42px;height:42px;transform:rotate(-90deg)}
  circle.track,#ring{fill:none;stroke-width:4;stroke:color-mix(in srgb,var(--text) 14%,transparent)}
  #ring{stroke:var(--accent);stroke-dasharray:0 100;transition:stroke-dasharray .4s}
  .amount{flex:1;min-width:180px;margin-left:6px;display:flex;flex-direction:column}
  #used{font-size:19px;font-weight:600;font-variant-numeric:tabular-nums}
  [role=status]{margin:0;font-size:12px;opacity:.85}
  [role=status]:empty{display:none}
  #said{flex-basis:100%;text-align:center}
  #cleaner{width:min(340px,86vw);box-sizing:border-box;max-height:90vh;overflow:auto;padding:18px;border:1px solid var(--border);border-radius:20px;
    background:var(--tint-solid);color:var(--text);box-shadow:0 12px 40px rgba(0,0,0,.45)}
  #cleaner::backdrop{background:rgba(0,0,0,.35)}
  #cleaner{text-align:left}
  h2{margin:0 8px 8px;font-size:13px;font-weight:500;opacity:.75}
  .row{display:flex;align-items:center;gap:10px;width:100%;border-radius:10px;padding:0 8px;background:none;text-align:left}
  .row img{width:16px;height:16px;border-radius:4px;object-fit:contain}
  .row img:not([src]){visibility:hidden}
  .row span,li span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  fieldset{display:flex;margin:18px 0 0;padding:3px;border:0;border-radius:999px;background:color-mix(in srgb,var(--text) 8%,transparent)}
  fieldset label{position:relative;flex:1;padding:5px 0;border-radius:999px;font-size:13px;text-align:center}
  fieldset label:has(:checked){background:color-mix(in srgb,var(--text) 18%,transparent)}
  [name=level]{position:absolute;inset:0;width:auto;height:auto;margin:0;padding:0;border:0;border-radius:999px;background:none;appearance:none}
  ul{margin:10px 0;padding:0 8px;list-style:none;font-size:13px}
  li{display:flex;gap:10px;padding:4px 0}
  .off{opacity:.5}
  #warn{margin:0 8px 10px;font-size:12px}
  #clean{width:100%;background:var(--accent);color:var(--tint-solid);font-weight:600}
  #clean:not(:disabled):hover{background:color-mix(in srgb,var(--accent) 88%,var(--text))}
  #cleaned{margin-top:10px;text-align:center}
`

/** The numbers come once the page is there, so that measuring never holds up a new tab. */
const memoryHtml = (
  token: string,
): string => `<section id="memory" aria-label="Memory" data-token="${esc(token)}">
<svg viewBox="0 0 36 36" aria-hidden="true"><circle class="track" cx="18" cy="18" r="15"/><circle id="ring" cx="18" cy="18" r="15" pathLength="100"/></svg>
<div class="amount"><span id="used">…</span><small id="of">Measuring</small></div>
<button id="sleep">Sleep background tabs</button><button popovertarget="cleaner">Clean up</button>
<p id="said" role="status"></p></section>
<div id="cleaner" popover role="dialog" aria-label="Memory and cleaner"><h2>Tabs that use the most</h2><div id="tabs"></div>
<fieldset aria-label="How much to clean">${[
  ['min', 'Min'],
  ['med', 'Med'],
  ['max', 'Max'],
]
  .map(
    ([value, name], i) =>
      `<label><input type="radio" name="level" value="${value}"${i ? '' : ' checked'}>${name}</label>`,
  )
  .join('')}</fieldset>
<ul id="parts"></ul><p id="warn" hidden>Signs you out of every website.</p>
<button id="clean">Start cleaning</button><p id="cleaned" role="status"></p></div>`

export function newTabHtml(
  engine: SearchEngineId,
  top: { url: string; title: string; icon: string | null }[],
  blocked: BlockCounts,
  /** How solid the window is, in percent. The sky lets the same amount through. */
  opacity: number,
  /** The sidebar's side in Zen Mode. The scene then fills the window, and this page shows its part of it. */
  zen: Side | null = null,
  /** For the memory card's requests; null leaves the card out. */
  token: string | null = null,
  now = new Date(),
): string {
  const e = SEARCH_ENGINES[engine]
  const tiles = top
    .map((r) => {
      const name = r.title.trim() || siteName(r.url)
      const icon = r.icon
        ? `<img src="${esc(r.icon)}" alt="" draggable="false">`
        : `<i data-letter="${esc(([...name][0] ?? '').toUpperCase())}"></i>`
      return `<a class="tile" href="${esc(r.url)}" title="${esc(`${name}\n${r.url}`)}">${icon}<span>${esc(name)}</span></a>`
    })
    .join('')
  const whole = zen
    ? `.scene{${zen === 'right' ? `${SUN_BESIDE};` : ''}inset:auto;top:-${INSET}px;left:-${zen === 'left' ? SIDEBAR_WIDTH : INSET}px;width:calc(100vw + ${SIDEBAR_WIDTH + INSET}px);height:calc(100vh + ${INSET * 2}px)}`
    : ''
  const stat = (label: string, n: number) =>
    `<div><dt>${label}</dt><dd>${n.toLocaleString('en')}</dd></div>`
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>New tab</title><style>${STYLE}${token ? MEMORY_STYLE : ''}:root{--clear:${skyOpacity(opacity)};background:color-mix(in srgb,var(--tint-base) ${opacity}%,transparent)}${whole}</style></head>
<body>${SCENE}<main><div id="time">${esc(time(now))}</div><div id="date">${esc(date(now))}</div>
<form action="${esc(e.action)}" method="get">
<input name="${esc(e.param)}" placeholder="Search the web" autocomplete="off"></form>
<nav aria-label="Sites">${tiles}</nav></main>
<footer>${token ? memoryHtml(token) : ''}
<dl aria-label="Ads and trackers blocked">${stat('Blocked today', blocked.today)}${stat('Past 7 days', blocked.week)}${stat('Ads and trackers blocked', blocked.total)}</dl></footer>
<script>${CLOCK}</script>${token ? `<script>${MEMORY}</script>` : ''}</body></html>`
}
