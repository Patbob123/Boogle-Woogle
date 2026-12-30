import type { Settings } from '@boogle/protocol'
import type { DefaultBrowserState } from '../default-browser'
import type { EngineState } from '../net/engine-update'
import type { Bookmark } from '../profile/bookmarks'
import type { HistoryRow } from '../profile/history'
import { SEARCH_ENGINES } from '../url'

export function esc(s: string): string {
  return s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] as string,
  )
}

const CSS = `
  :root{--field:color-mix(in srgb,var(--text) 8%,transparent);--field-hover:color-mix(in srgb,var(--text) 14%,transparent);
    --muted:color-mix(in srgb,var(--text) 65%,transparent)}
  html,body{min-height:100%;margin:0}
  body{background:var(--tint-solid);color:var(--text);font:14px system-ui,sans-serif}
  main{width:min(760px,90vw);margin:0 auto;padding:34px 0 60px}
  h1{font-weight:500;font-size:22px;margin:0 0 20px}
  h2{font-weight:500;font-size:13px;margin:26px 0 8px;color:var(--muted)}
  a{color:inherit;text-decoration:none}
  input,select,button{font:inherit;color:inherit;border:1px solid var(--field-hover);
    border-radius:999px;background:var(--field);outline:none}
  input[type=search],input[type=text],input[type=url],select{height:34px;padding:0 16px}
  input:focus,select:focus{border-color:var(--accent)}
  option{background:var(--tint-solid)}
  input[type=checkbox]{accent-color:var(--accent)}
  button{padding:6px 14px}
  button:hover{background:var(--field-hover)}
  .search input{width:100%;box-sizing:border-box}
  .row{display:flex;align-items:center;gap:10px;padding:7px 10px;border-radius:10px}
  .row:hover{background:var(--field)}
  .row a{display:flex;flex-direction:column;flex:1;min-width:0}
  .row a span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .muted{color:var(--muted);font-size:12px}
  .row button{padding:3px 10px;font-size:12px}
  details summary{list-style:none;cursor:pointer;font-size:12px;padding:3px 10px;border-radius:999px;background:var(--field)}
  details[open]{flex-basis:100%}
  details form{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
  .bm{flex-wrap:wrap}
  .bar{display:flex;gap:8px;margin-top:22px}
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

export function bookmarksHtml(token: string, all: Bookmark[]): string {
  const folders: { id: number | ''; label: string }[] = [{ id: '', label: 'Bookmarks bar' }]
  const tree: { node: Bookmark; depth: number }[] = []
  const walk = (parent: number | null, depth: number) => {
    for (const node of all.filter((b) => b.parent === parent)) {
      tree.push({ node, depth })
      if (node.url === null) {
        folders.push({ id: node.id, label: `${'— '.repeat(depth + 1)}${node.title}` })
        walk(node.id, depth + 1)
      }
    }
  }
  walk(null, 0)
  const picker = (selected: number | null) =>
    `<select name="parent">${folders
      .map(
        (f) =>
          `<option value="${f.id}"${f.id === (selected ?? '') ? ' selected' : ''}>${esc(f.label)}</option>`,
      )
      .join('')}</select>`
  const rows = tree
    .map(({ node, depth }) => {
      const label =
        node.url === null
          ? `<a><span>📁 ${esc(node.title)}</span></a>`
          : `<a href="${esc(node.url)}"><span>${esc(node.title || node.url)}</span><span class="muted">${esc(node.url)}</span></a>`
      const url =
        node.url === null ? '' : `<input type="url" name="url" value="${esc(node.url)}" required>`
      return `<div class="row bm" style="margin-left:${depth * 22}px">${label}
        ${form(token, 'bookmarks.remove', `${hidden('id', node.id)}<button>Remove</button>`)}
        <details><summary>Edit</summary>${form(
          token,
          'bookmarks.update',
          `${hidden('id', node.id)}
          <input type="text" name="title" value="${esc(node.title)}"${node.url === null ? ' required' : ' placeholder="No name, just the icon"'}>${url}${picker(node.parent)}
          <button>Save</button>`,
        )}</details></div>`
    })
    .join('')
  return layout(
    'Bookmarks',
    `<h1>Bookmarks</h1>${rows || '<p class="muted">Nothing here yet. Ctrl+D bookmarks the page you are on.</p>'}
    <h2>New folder</h2>
    ${form(token, 'bookmarks.folder', `<input type="text" name="title" placeholder="Folder name" required> ${picker(null)} <button>Create</button>`)}
    <div class="bar">${form(token, 'bookmarks.import', '<button>Import from an HTML file…</button>')}</div>`,
  )
}

export function privacyHtml(token: string, sites: { domain: string; cookies: number }[]): string {
  const check = (name: string, label: string, on = true) =>
    `<label class="field"><span>${label}</span><input type="checkbox" name="${name}"${on ? ' checked' : ''}></label>`
  const rows = sites
    .map(
      (s) => `<div class="row"><a><span>${esc(s.domain)}</span>
      <span class="muted">${s.cookies} ${s.cookies === 1 ? 'cookie' : 'cookies'}</span></a>
      ${form(token, 'site.remove', `${hidden('domain', s.domain)}<button>Remove</button>`)}</div>`,
    )
    .join('')
  return layout(
    'Cookies and browsing data',
    `<h1>Clear browsing data</h1>${form(
      token,
      'data.clear',
      `${check('history', 'Browsing history')}
      <label class="field"><span>…from</span><select name="range">
        <option value="hour">the last hour</option><option value="day">the last 24 hours</option>
        <option value="week">the last 7 days</option><option value="all" selected>all time</option>
      </select></label>
      ${check('cache', 'Cached files (all time)')}
      ${check('cookies', 'Cookies and site data (all time; signs you out of sites)', false)}
      ${check('permissions', 'Site permissions (all time)', false)}
      <p><button>Clear</button></p>`,
    )}
    <h2>Cookies by site</h2>${rows || '<p class="muted">No cookies.</p>'}`,
  )
}

export function extensionsHtml(
  token: string,
  list: {
    path: string
    name: string
    enabled: boolean
    version: string | null
    error: string | null
    storeId: string | null
    update: string | null
  }[],
): string {
  const rows = list
    .map((x) => {
      const state = x.error ?? (x.enabled ? `Version ${x.version ?? '?'}` : 'Off')
      const on = x.enabled ? '' : hidden('on', 'on')
      const source = x.storeId ? 'Chrome Web Store' : x.path
      const update = x.update
        ? form(
            token,
            'extensions.update',
            `${hidden('path', x.path)}<button>Version ${esc(x.update)} wants more access…</button>`,
          )
        : ''
      return `<div class="row"><a><span>${esc(x.name)}</span>
        <span class="muted">${esc(state)} · ${esc(source)}</span></a>${update}
        ${form(token, 'extensions.enable', `${hidden('path', x.path)}${on}<button>${x.enabled ? 'Turn off' : 'Turn on'}</button>`)}
        ${form(token, 'extensions.remove', `${hidden('path', x.path)}<button>Remove</button>`)}</div>`
    })
    .join('')
  return layout(
    'Extensions',
    `<h1>Extensions</h1>${rows || '<p class="muted">No extensions yet.</p>'}
    <div class="bar">${form(token, 'extensions.add', '<button>Add an unpacked extension…</button>')}</div>
    <p class="muted">To add one from the <a href="https://chromewebstore.google.com/" style="text-decoration:underline">Chrome Web Store</a>,
    open its page there and press “Add to Boogle” in the toolbar. Those are kept up to date.</p>
    <p class="muted">Extensions don't run in private windows. Reload open pages after adding one.</p>`,
  )
}

/** What the key to the cookies on disk is kept in: the system's keyring, nothing safe, or there is no key. */
export type CookieKey = 'keyring' | 'weak' | 'off'

function securityHtml(engine: EngineState, cookies: CookieKey): string {
  const { current, next, ended, checked } = engine
  const update = !next
    ? `<p>Browser engine: Electron ${esc(current)}${checked ? ', up to date.' : '.'}</p>`
    : `<p><b>Security update available.</b> Boogle Woogle runs on Electron ${esc(current)}, and ${esc(next)} is out.${ended ? ' Your version no longer gets security fixes.' : ''}</p>
      <p class="muted">In the boogle folder, run <code>pnpm --filter boogle update electron@${esc(next)}</code>, then install the package again.</p>`
  const saved = {
    keyring: 'Cookies are encrypted on disk, with a key in your system’s keyring.',
    weak: 'No keyring was found, so the cookies on disk are easy to decrypt. Turn on KWallet or GNOME Keyring to protect them.',
    off: 'Cookies are not encrypted on disk in this development version.',
  }[cookies]
  return `<h2>Security</h2>${update}<p>${saved}</p>`
}

export function settingsHtml(
  token: string,
  s: Settings,
  isDefault: DefaultBrowserState = 'unavailable',
  security?: { engine: EngineState; cookies: CookieKey },
): string {
  const options = Object.entries(SEARCH_ENGINES)
    .map(
      ([id, e]) =>
        `<option value="${id}"${id === s.searchEngine ? ' selected' : ''}>${e.name}</option>`,
    )
    .join('')
  const sleep = Object.entries({
    15: 'After 15 minutes',
    30: 'After 30 minutes',
    60: 'After 1 hour',
    180: 'After 3 hours',
    0: 'Never',
  })
    .sort(([a], [b]) => (Number(a) || Infinity) - (Number(b) || Infinity))
    .map(
      ([n, label]) =>
        `<option value="${n}"${Number(n) === s.sleepAfter ? ' selected' : ''}>${label}</option>`,
    )
    .join('')
  const opacity = [
    [100, 'Off'],
    [80, 'A little'],
    [55, 'Translucent'],
    [35, 'Very translucent'],
  ]
    .map(
      ([n, label]) =>
        `<option value="${n}"${n === s.windowOpacity ? ' selected' : ''}>${label}</option>`,
    )
    .join('')
  const theme = Object.entries({
    desktop: 'From ~/.config/theme/theme.conf',
    system: 'Light or dark, like the system',
    dark: 'Dark',
    light: 'Light',
  })
    .map(
      ([id, label]) =>
        `<option value="${id}"${id === s.theme ? ' selected' : ''}>${label}</option>`,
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
      ${check('blockAds', 'Block ads and trackers')}
      ${check('warnDangerous', 'Warn before opening sites known for phishing or malware')}
      ${check('httpsOnly', 'Warn before opening sites without an encrypted connection')}
      ${check('restoreSession', 'Reopen your windows and tabs on startup')}
      ${check('showBookmarksBar', 'Show the bookmarks bar')}
      ${check('compact', 'Compact mode: hide the bars until the mouse reaches the top of the window (Ctrl+Alt+C)')}
      <label class="field"><span>Put background tabs to sleep to save memory</span><select name="sleepAfter">${sleep}</select></label>
      <label class="field"><span>Colours</span><select name="theme">${theme}</select></label>
      <label class="field"><span>See-through window</span><select name="windowOpacity">${opacity}</select></label>
      <p><button>Save</button></p>`,
    )}${security ? securityHtml(security.engine, security.cookies) : ''}<h2>Default browser</h2>${
      {
        yes: '<p>Links from other programs open in Boogle Woogle.</p>',
        no: form(
          token,
          'browser.default',
          '<div class="field"><span>Open links from other programs in Boogle Woogle</span><button>Make default</button></div>',
        ),
        unavailable:
          '<p class="muted">Install the Boogle Woogle package to make it your default browser.</p>',
      }[isDefault]
    }`,
  )
}
