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

/** The clock is the only script the page may run. */
export const newTabCsp = (engine: SearchEngineId): string =>
  `default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${createHash('sha256').update(CLOCK).digest('base64')}'; form-action ${new URL(SEARCH_ENGINES[engine].action).origin}; base-uri 'none'; frame-ancestors 'none'`

const STYLE = `
  :root{${SCENE_VARS}
    --glass:color-mix(in srgb,var(--bg) 50%,transparent);--glass-hover:color-mix(in srgb,var(--bg) 75%,transparent);
    --border:color-mix(in srgb,var(--text) 14%,transparent)}
  html,body{height:100%;margin:0}
  body{display:grid;grid-template-rows:1fr auto;color:var(--text);font:15px system-ui,sans-serif}
  .scene{position:fixed;inset:0;width:100%;height:100%;z-index:-1}
  main{align-self:center;justify-self:center;width:min(560px,86vw);padding:24px 0;text-align:center}
  #time{font-size:clamp(56px,13vh,104px);font-weight:300;line-height:1;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
  #date{margin:10px 0 30px;opacity:.8}
  input{width:100%;box-sizing:border-box;height:46px;padding:0 22px;border:1px solid var(--border);
    border-radius:999px;background:var(--glass);color:inherit;font:inherit;outline:none}
  input:focus{border-color:var(--accent)}
  input::placeholder{color:var(--text);opacity:.6}
  nav{display:flex;flex-wrap:wrap;justify-content:center;gap:8px;margin-top:20px}
  .tile{max-width:160px;padding:7px 14px;border-radius:999px;background:var(--glass);color:inherit;
    font-size:12px;text-decoration:none;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .tile:hover{background:var(--glass-hover)}
  dl{display:flex;justify-content:center;gap:40px;margin:0;padding:0 20px 24px;text-align:center}
  dl div{display:flex;flex-direction:column-reverse}
  dt{font-size:12px;opacity:.8}
  dd{margin:0;font-size:24px;font-variant-numeric:tabular-nums}
  @media (max-height:420px){dl{display:none}}
`

export function newTabHtml(
  engine: SearchEngineId,
  top: { url: string; title: string }[],
  blocked: BlockCounts,
  /** How solid the window is, in percent. The sky lets the same amount through. */
  opacity: number,
  /** The sidebar's side in Zen Mode. The scene then fills the window, and this page shows its part of it. */
  zen: Side | null = null,
  now = new Date(),
): string {
  const e = SEARCH_ENGINES[engine]
  const tiles = top
    .map((r) => {
      const name = r.title || new URL(r.url).hostname
      return `<a class="tile" href="${esc(r.url)}" title="${esc(r.url)}">${esc(name)}</a>`
    })
    .join('')
  const whole = zen
    ? `.scene{${zen === 'right' ? `${SUN_BESIDE};` : ''}inset:auto;top:-${INSET}px;left:-${zen === 'left' ? SIDEBAR_WIDTH : INSET}px;width:calc(100vw + ${SIDEBAR_WIDTH + INSET}px);height:calc(100vh + ${INSET * 2}px)}`
    : ''
  const stat = (label: string, n: number) =>
    `<div><dt>${label}</dt><dd>${n.toLocaleString('en')}</dd></div>`
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>New tab</title><style>${STYLE}:root{--clear:${skyOpacity(opacity)};background:color-mix(in srgb,var(--tint-base) ${opacity}%,transparent)}${whole}</style></head>
<body>${SCENE}<main><div id="time">${esc(time(now))}</div><div id="date">${esc(date(now))}</div>
<form action="${esc(e.action)}" method="get">
<input name="${esc(e.param)}" placeholder="Search the web" autocomplete="off"></form>
<nav>${tiles}</nav></main>
<dl aria-label="Ads and trackers blocked">${stat('Blocked today', blocked.today)}${stat('Past 7 days', blocked.week)}${stat('Ads and trackers blocked', blocked.total)}</dl>
<script>${CLOCK}</script></body></html>`
}
