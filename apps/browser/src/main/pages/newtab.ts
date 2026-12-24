import { createHash } from 'node:crypto'
import type { SearchEngineId } from '@boogle/protocol'
import type { BlockCounts } from '../net/block-stats'
import type { HistoryRow } from '../profile/history'
import { SEARCH_ENGINES } from '../url'
import { esc } from './render'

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

/** x, y and radius of each star. */
const STARS = [
  [90, 120, 1.6],
  [210, 260, 1.1],
  [305, 90, 1.3],
  [420, 330, 1.5],
  [500, 170, 1],
  [610, 60, 1.7],
  [735, 210, 1.1],
  [860, 110, 1.4],
  [985, 45, 1],
  [1060, 250, 1.6],
  [1190, 140, 1.2],
  [1290, 300, 1],
  [1375, 80, 1.8],
  [1465, 220, 1.2],
  [1545, 110, 1.4],
  [150, 420, 1.2],
  [1500, 400, 1.1],
  [330, 480, 1],
]

/** A low sun behind rolling hills. Anchored to the bottom, so small windows lose sky, not hills. */
const SCENE = `<svg class="scene" viewBox="0 0 1600 900" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
<defs>
<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" stop-color="var(--bg)" stop-opacity="var(--clear)"/><stop offset=".55" stop-color="var(--sky)" stop-opacity="var(--clear)"/><stop offset=".85" stop-color="var(--dusk)"/></linearGradient>
<linearGradient id="sun" x1="0" y1="0" x2="0" y2="1">
<stop offset="0" stop-color="var(--gold)"/><stop offset=".6" stop-color="var(--accent)"/></linearGradient>
<radialGradient id="glow"><stop offset="0" stop-color="var(--accent)" stop-opacity=".38"/><stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></radialGradient>
<mask id="slits"><rect width="1600" height="900" fill="#fff"/>
<path d="M1150 640h320v5h-320zM1150 664h320v8h-320zM1150 692h320v11h-320zM1150 723h320v14h-320z" fill="#000"/></mask>
</defs>
<rect width="1600" height="900" fill="url(#sky)"/>
<g fill="var(--stars)" opacity=".6">${STARS.map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}"/>`).join('')}</g>
<circle cx="1310" cy="650" r="330" fill="url(#glow)"/>
<circle cx="1310" cy="650" r="120" fill="url(#sun)" mask="url(#slits)"/>
<path fill="var(--hill-1)" d="M0 720C160 660 300 650 460 700S760 770 940 715S1290 660 1600 735V900H0Z"/>
<path fill="var(--hill-2)" d="M0 770C220 730 380 800 600 780S960 720 1180 765S1460 805 1600 765V900H0Z"/>
<path fill="var(--hill-3)" d="M0 805C180 845 380 785 620 825S1080 855 1300 810S1520 800 1600 825V900H0Z"/>
<path fill="var(--hill-4)" d="M0 865C260 835 520 880 800 862S1340 850 1600 872V900H0Z"/>
</svg>`

const STYLE = `
  :root{--bg:var(--tint-solid);--sky:var(--raised);--dusk:color-mix(in srgb,var(--raised) 72%,var(--accent));--gold:light-dark(color-mix(in srgb,var(--warn) 25%,#ffd890),var(--warn));--stars:light-dark(transparent,var(--text));
    --hill-1:color-mix(in srgb,var(--raised) 86%,var(--accent));--hill-2:color-mix(in srgb,var(--raised) 95%,var(--accent));
    --hill-3:color-mix(in srgb,var(--raised) 50%,var(--bg));--hill-4:color-mix(in srgb,var(--raised) 18%,var(--bg));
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
  top: HistoryRow[],
  blocked: BlockCounts,
  /** How solid the window is, in percent. The sky lets the same amount through. */
  opacity: number,
  now = new Date(),
): string {
  const e = SEARCH_ENGINES[engine]
  const tiles = top
    .map((r) => {
      const name = r.title || new URL(r.url).hostname
      return `<a class="tile" href="${esc(r.url)}" title="${esc(r.url)}">${esc(name)}</a>`
    })
    .join('')
  const stat = (label: string, n: number) =>
    `<div><dt>${label}</dt><dd>${n.toLocaleString('en')}</dd></div>`
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>New tab</title><style>${STYLE}:root{--clear:${opacity === 100 ? 1 : (opacity / 200).toFixed(2)};background:color-mix(in srgb,var(--tint-base) ${opacity}%,transparent)}</style></head>
<body>${SCENE}<main><div id="time">${esc(time(now))}</div><div id="date">${esc(date(now))}</div>
<form action="${esc(e.action)}" method="get">
<input name="${esc(e.param)}" placeholder="Search the web" autocomplete="off"></form>
<nav>${tiles}</nav></main>
<dl aria-label="Ads and trackers blocked">${stat('Blocked today', blocked.today)}${stat('Past 7 days', blocked.week)}${stat('Ads and trackers blocked', blocked.total)}</dl>
<script>${CLOCK}</script></body></html>`
}
