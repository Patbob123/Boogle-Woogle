import type { SearchEngineId, Settings } from '@boogle/protocol'
import type { HistoryRow } from '../profile/history'
import { SEARCH_ENGINES } from '../url'

export function esc(s: string): string {
  return s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string,
  )
}

const CSS = `
  html,body{min-height:100%;margin:0}
  body{background:#120c1c;color:#e8d9f0;font:14px system-ui,sans-serif}
  main{width:min(760px,90vw);margin:0 auto;padding:34px 0 60px}
  h1{font-weight:500;font-size:22px;margin:0 0 20px}
  h2{font-weight:500;font-size:13px;margin:26px 0 8px;color:rgba(232,217,240,.6)}
  a{color:inherit;text-decoration:none}
  input,select,button{font:inherit;color:inherit;border:1px solid rgba(255,255,255,.1);
    border-radius:999px;background:rgba(255,255,255,.07);outline:none}
  input[type=search],input[type=text],input[type=url],select{height:34px;padding:0 16px}
  input:focus,select:focus{border-color:#ff6ec7}
  option{background:#120c1c}
  input[type=checkbox]{accent-color:#ff6ec7}
  button{padding:6px 14px}
  button:hover{background:rgba(255,255,255,.14)}
  .search input{width:100%;box-sizing:border-box}
  .row{display:flex;align-items:center;gap:10px;padding:7px 10px;border-radius:10px}
  .row:hover{background:rgba(255,255,255,.06)}
  .row a{display:flex;flex-direction:column;flex:1;min-width:0}
  .row a span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .muted{color:rgba(232,217,240,.6);font-size:12px}
  .row button{padding:3px 10px;font-size:12px}
  .field{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:10px 0}
`

function layout(title: string, body: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head>
<body><main>${body}</main></body></html>`
}

const hidden = (name: string, value: string | number) =>
  `<input type="hidden" name="${name}" value="${esc(String(value))}">`

/** A form that posts one action back to the internal page it is on. */
function form(token: string, action: string, inner: string, path = ''): string {
  return `<form method="post" action="/${path}">${hidden('token', token)}${hidden('action', action)}${inner}</form>`
}

export function newTabHtml(engine: SearchEngineId, top: HistoryRow[]): string {
  const e = SEARCH_ENGINES[engine]
  const tiles = top
    .map((r) => {
      const name = r.title || new URL(r.url).hostname
      return `<a class="tile" href="${esc(r.url)}" title="${esc(r.url)}">${esc(name)}</a>`
    })
    .join('')
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>New tab</title>
<style>
  html,body{height:100%;margin:0}
  body{display:grid;place-items:center;background:#120c1c;color:#e8d9f0;font:15px system-ui,sans-serif}
  main{width:min(560px,86vw);text-align:center}
  h1{font-weight:500;font-size:28px;margin:0 0 22px;letter-spacing:.3px;opacity:.9}
  input{width:100%;box-sizing:border-box;height:44px;padding:0 22px;border:1px solid rgba(255,255,255,.1);
    border-radius:999px;background:rgba(255,255,255,.07);color:inherit;font:inherit;outline:none}
  input:focus{border-color:#ff6ec7}
  input::placeholder{color:rgba(232,217,240,.5)}
  nav{display:flex;flex-wrap:wrap;justify-content:center;gap:8px;margin-top:22px}
  .tile{max-width:160px;padding:7px 14px;border-radius:999px;background:rgba(255,255,255,.05);color:inherit;
    font-size:12px;text-decoration:none;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .tile:hover{background:rgba(255,255,255,.12)}
</style></head>
<body><main><h1>Boogle Woogle</h1>
<form action="${esc(e.action)}" method="get">
<input name="${esc(e.param)}" placeholder="Search the web" autocomplete="off" autofocus></form>
<nav>${tiles}</nav></main></body></html>`
}

export function historyHtml(token: string, query: string, rows: HistoryRow[]): string {
  let day = ''
  let list = ''
  for (const r of rows) {
    const date = new Date(r.visitedAt)
    const d = date.toLocaleDateString('en', { dateStyle: 'full' })
    if (d !== day) {
      day = d
      list += `<h2>${esc(d)}</h2>`
    }
    const time = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
    list += `<div class="row"><span class="muted">${time}</span>
      <a href="${esc(r.url)}"><span>${esc(r.title || r.url)}</span><span class="muted">${esc(r.url)}</span></a>
      ${form(token, 'history.delete', `${hidden('url', r.url)}<button>Remove</button>`)}</div>`
  }
  return layout(
    'History',
    `<h1>History</h1>
    <form class="search" method="get" action="/">
    <input type="search" name="q" value="${esc(query)}" placeholder="Search history" autofocus></form>
    ${list || `<p class="muted">${query ? 'No matches.' : 'Nothing here yet.'}</p>`}`,
  )
}

export function settingsHtml(token: string, s: Settings): string {
  const options = Object.entries(SEARCH_ENGINES)
    .map(
      ([id, e]) =>
        `<option value="${id}"${id === s.searchEngine ? ' selected' : ''}>${e.name}</option>`,
    )
    .join('')
  const check = (name: keyof Settings, label: string) =>
    `<label class="field"><span>${label}</span><input type="checkbox" name="${name}"${s[name] ? ' checked' : ''}></label>`
  return layout(
    'Settings',
    `<h1>Settings</h1>${form(
      token,
      'settings.save',
      `<label class="field"><span>Search engine</span><select name="searchEngine">${options}</select></label>
      ${check('searchSuggestions', 'Show suggestions from the search engine while typing')}
      ${check('restoreSession', 'Reopen your windows and tabs on startup')}
      ${check('showBookmarksBar', 'Show the bookmarks bar')}
      <p><button>Save</button></p>`,
    )}`,
  )
}
