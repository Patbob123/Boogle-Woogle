import type { Bookmark } from '../profile/bookmarks'
import type { HistoryRow } from '../profile/history'
import { esc, hidden, shell } from './shell'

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
  return shell(
    'history',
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
  return shell(
    'bookmarks',
    `<h1>Bookmarks</h1>${rows || '<p class="muted">Nothing here yet. Ctrl+D bookmarks the page you are on.</p>'}
    <h2>New folder</h2>
    ${form(token, 'bookmarks.folder', `<input type="text" name="title" placeholder="Folder name" required> ${picker(null)} <button>Create</button>`)}
    <h2>Import</h2>
    <div class="bar"><a class="button" href="boogle://settings/import">Import from another browser</a>${form(token, 'bookmarks.import', '<button>Import from an HTML file…</button>')}</div>`,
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
  return shell(
    'privacy',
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
    { title: 'Cookies and browsing data' },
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
  return shell(
    'extensions',
    `<h1>Extensions</h1>${rows || '<p class="muted">No extensions yet.</p>'}
    <div class="bar">${form(token, 'extensions.add', '<button>Add an unpacked extension…</button>')}</div>
    <p class="muted">To add one from the <a href="https://chromewebstore.google.com/" style="text-decoration:underline">Chrome Web Store</a>,
    open its page there and press “Add to Boogle” in the toolbar. Those are kept up to date.</p>
    <p class="muted">Extensions don't run in private windows. Reload open pages after adding one.</p>`,
  )
}
