import { createHash } from 'node:crypto'
import { PermissionKind, type SettingName, type Settings } from '@boogle/protocol'
import { PERMISSIONS } from '../../permissions'
import type { DefaultBrowserState } from '../default-browser'
import { WEBMAIL } from '../mail'
import type { EngineState } from '../net/engine-update'
import { isWindows, seeThrough } from '../platform'
import type { ImportResult, ImportSource } from '../profile/import-browser'
import { SEARCH_ENGINES } from '../url'
import { ENTRIES, type EntryId, esc, hidden, icon, shell } from './shell'

/** What the key to the cookies on disk is kept in: the system's keyring, nothing safe, or there is no key. */
export type CookieKey = 'keyring' | 'weak' | 'off'

export interface SettingsPage {
  token: string
  /** The path of the address: which section to show. */
  path: string
  /** What is being searched for. */
  query: string
  settings: Settings
  isDefault: DefaultBrowserState
  engine: EngineState
  cookies: CookieKey
  version: string
  sources: ImportSource[]
  /** What the last import did. */
  imported: ImportResult | null
  /** Show the permissions of just this site. */
  site: string | null
  permissions: { origin: string; answers: { kind: PermissionKind; allow: boolean }[] }[]
  /** The search engine's own icon as a data: URL, if it has been visited. */
  engineIcon: string | null
}

interface Section {
  id: EntryId
  rows: string
}

/** Shows one section, or whatever matches the search, and saves a setting as soon as it is changed. */
const SCRIPT = `
const box = document.querySelector('input[type=search]'), none = document.getElementById('none')
const home = document.body.dataset.section, site = new URLSearchParams(location.search).get('site')
function show() {
  const words = box.value.toLowerCase().split(/\\s+/).filter(Boolean)
  let any = false
  for (const s of document.querySelectorAll('section')) {
    let hits = 0
    for (const r of s.querySelectorAll('[data-find]')) {
      const hit = words.every((w) => r.dataset.find.includes(w))
      r.hidden = !hit
      if (hit) hits++
    }
    s.hidden = words.length ? !hits : s.id !== home
    if (!s.hidden) any = true
  }
  none.hidden = any
}
box.addEventListener('input', () => {
  show()
  const at = new URLSearchParams()
  if (site) at.set('site', site)
  if (box.value.trim()) at.set('q', box.value)
  history.replaceState(null, '', '/' + home + (at.size ? '?' + at : ''))
})
document.addEventListener('change', (e) => {
  if (e.target.form && 'auto' in e.target.form.dataset) e.target.form.requestSubmit()
})
show()
`

export const SETTINGS_CSP = `default-src 'none'; style-src 'unsafe-inline'; img-src data:; script-src 'sha256-${createHash('sha256').update(SCRIPT).digest('base64')}'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`

const STYLE = `
  [hidden]{display:none!important}
  main{width:min(680px,100% - 48px);padding-top:20px}
  .find{position:relative;margin-bottom:8px}
  .find svg{position:absolute;left:14px;top:9px;opacity:.6}
  .find input{width:100%;box-sizing:border-box;padding-left:42px}
  section h2{margin:26px 0 10px;font-size:16px;color:inherit}
  .card{border-radius:12px;background:var(--field);overflow:hidden}
  .item{display:flex;align-items:center;justify-content:space-between;gap:20px;min-height:32px;padding:9px 18px;scroll-margin-top:40vh}
  .item+.item,form+.item,:is(form,.item)+form>.item:first-of-type{border-top:1px solid var(--field-hover)}
  .item>span:first-child{flex:1;min-width:0}
  .item small{display:block;margin-top:2px;font-size:12px;color:var(--muted)}
  .item svg{width:16px;height:16px;opacity:.7}
  a.item:hover,label.item:hover{background:var(--field)}
  .item select{max-width:55%}
  .lead{display:flex;align-items:center;gap:14px}
  .engine{flex:none;width:20px;height:20px;margin-right:-8px;border-radius:5px}
  .engine.letter{display:grid;place-items:center;border-radius:50%;color:#fff;font-size:12px;font-weight:600}
  .crumb{display:inline-flex;align-items:center;gap:6px;margin-top:22px;color:var(--muted)}
  .crumb svg{width:14px;height:14px}
  input[type=radio]{accent-color:var(--accent)}
  .switch{appearance:none;flex:none;position:relative;width:36px;height:20px;margin:0;cursor:pointer}
  .switch::after{content:'';position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;background:var(--text);opacity:.7;transition:left .12s}
  .switch:checked{background:var(--accent);border-color:var(--accent)}
  .switch:checked::after{left:18px;background:var(--tint-solid);opacity:1}
  :is(.switch,button,a,input[type=radio]):focus-visible{outline:2px solid var(--accent);outline-offset:2px}
`

/** One line of a card. \`words\` are extra things it can be found by. */
function row(
  label: string,
  control = '',
  o: { note?: string; words?: string; href?: string } = {},
) {
  const find = esc(`${label} ${o.note ?? ''} ${o.words ?? ''}`.toLowerCase())
  const text = `<span>${esc(label)}${o.note ? `<small>${esc(o.note)}</small>` : ''}</span>`
  return o.href
    ? `<a class="item" data-find="${find}" href="${esc(o.href)}">${text}${icon(/^https:/.test(o.href) ? 'external' : 'forward')}</a>`
    : `<div class="item" data-find="${find}">${text}${control}</div>`
}

/** Posts to the address the page has at that moment, so it comes back to the same section or search. */
const post = (token: string, action: string, inner: string, attributes = '') =>
  `<form method="post"${attributes}>${hidden('token', token)}${hidden('action', action)}${inner}</form>`

export function settingsHtml(p: SettingsPage): string {
  const { settings: s, token } = p
  const setting = (name: SettingName, item: string) =>
    post(token, 'settings.save', hidden('name', name) + item, ' data-auto')
  const line = (
    tag: 'label' | 'div',
    name: string,
    label: string,
    control: string,
    note = '',
    words = '',
  ) =>
    `<${tag} class="item" id="${name}" data-find="${esc(`${label} ${note} ${words}`.toLowerCase())}"><span>${esc(label)}${note ? `<small>${esc(note)}</small>` : ''}</span>${control}</${tag}>`
  const toggle = (name: SettingName, label: string, note = '', words = '') =>
    setting(
      name,
      line(
        'label',
        name,
        label,
        `<input class="switch" type="checkbox" role="switch" name="value"${s[name] ? ' checked' : ''}>`,
        note,
        words,
      ),
    )
  const pick = (
    name: SettingName,
    label: string,
    options: [string | number, string][],
    note = '',
    before = '',
  ) =>
    setting(
      name,
      line(
        'label',
        name,
        label,
        `${before}<select name="value">${options
          .map(
            ([v, text]) =>
              `<option value="${v}"${v === s[name] ? ' selected' : ''}>${esc(text)}</option>`,
          )
          .join('')}</select>`,
        note,
        options.map(([, text]) => text).join(' '),
      ),
    )
  const choice = (name: SettingName, value: string, on: boolean, label: string) =>
    line(
      'label',
      `${name}-${value || 'off'}`,
      label,
      `<input type="radio" name="value" value="${value}"${on ? ' checked' : ''}>`,
      '',
      'on startup restore session tabs',
    )

  const { current, next, ended, checked } = p.engine
  const sections: Section[] = [
    {
      id: 'start',
      rows: `<div class="card">
        ${row('Import bookmarks and settings', '', { href: 'boogle://settings/import', words: 'brave chrome chromium edge vivaldi history browser' })}
        ${
          {
            yes: row('Boogle Woogle is your default browser'),
            no: row(
              'Default browser',
              post(token, 'browser.default', '<button>Make default</button>'),
              { note: 'Open links from other programs in Boogle Woogle' },
            ),
            unavailable: row('Default browser', '', {
              note: 'Install the Boogle Woogle package to make it your default browser.',
            }),
          }[p.isDefault]
        }</div>
        <h2>On startup</h2><div class="card">${setting(
          'restoreSession',
          choice('restoreSession', '', !s.restoreSession, 'Open the new tab page') +
            choice('restoreSession', 'on', s.restoreSession, 'Continue where you left off'),
        )}</div>
        <h2>Downloads</h2><div class="card">
        ${toggle('askDownload', 'Ask where to save each file', 'Otherwise files go straight to your Downloads folder', 'download folder name prompt')}
        </div>`,
    },
    {
      id: 'import',
      rows: importHtml(p),
    },
    {
      id: 'appearance',
      rows: `<div class="card">
        ${pick(
          'theme',
          'Colours',
          [
            ...(isWindows ? [] : [['desktop', 'From theme.conf'] as [string, string]]),
            ['system', 'Like the system'],
            ['dark', 'Dark'],
            ['light', 'Light'],
          ],
          isWindows ? '' : 'theme.conf is your own theme, in ~/.config/theme',
        )}
        ${
          seeThrough
            ? pick('windowOpacity', 'See-through window', [
                [100, 'Off'],
                [80, 'A little'],
                [55, 'Translucent'],
                [35, 'Very translucent'],
              ])
            : ''
        }
        ${pick(
          'menuOpacity',
          'Frosted menus',
          [
            [100, 'Off'],
            [85, 'A little'],
            [70, 'Frosted'],
            [55, 'Very frosted'],
          ],
          'How much of the page shows through menus and dialogs',
        )}
        ${pick('menuBlur', 'Blur of frosted menus', [
          [6, 'Light'],
          [14, 'Medium'],
          [28, 'Strong'],
        ])}
        ${toggle('showBookmarksBar', 'Show the bookmarks bar', 'Ctrl+Shift+B')}
        ${toggle('tabPreviews', 'Tab previews', 'Rest the mouse on a tab to see its page and how much memory it uses', 'hover picture thumbnail memory')}
        ${toggle('compact', 'Compact mode', 'Hide the bars until the mouse reaches their edge of the window (Ctrl+Alt+C)')}
        ${toggle('zen', 'Zen Mode', 'Tabs, address and buttons in a sidebar, like Zen Browser (Ctrl+Alt+Z)', 'vertical tabs')}
        ${pick('zenSide', 'Side of the Zen Mode sidebar', [
          ['right', 'Right'],
          ['left', 'Left'],
        ])}
        ${row('Window buttons', '', { href: 'boogle://settings/buttons', note: 'Move minimize, maximize and close to the left or right, or change how they look', words: 'side' })}
      </div>`,
    },
    {
      id: 'buttons',
      rows: `<div class="card">
        ${pick('buttonStyle', 'Style', [
          ['icons', 'Icons'],
          ['dots', 'Dots'],
        ])}
        ${pick('buttonSide', 'Side of the window', [
          ['left', 'Left'],
          ['right', 'Right'],
        ])}
        ${toggle('buttonColours', 'Colour under the mouse', 'Red, yellow and green; otherwise they only light up')}
        ${toggle('buttonMinimize', 'Show the minimize button')}
        ${toggle('buttonMaximize', 'Show the maximize button', 'Double-clicking an empty part of the bar does the same')}
        ${toggle('buttonClose', 'Show the close button', 'Exit in the menu closes all of boogle')}
      </div>`,
    },
    {
      id: 'search',
      rows: `<div class="card">
        ${pick(
          'searchEngine',
          'Search engine',
          Object.entries(SEARCH_ENGINES).map(([id, e]) => [id, e.name]),
          'Used by the address bar and the new tab page',
          engineIcon(s.searchEngine, p.engineIcon),
        )}
        ${pick(
          'mailApp',
          'Open email links in',
          [
            ['ask', 'Ask the next time'],
            ...Object.entries(WEBMAIL),
            ['program', 'A mail program on this computer'],
          ],
          'Links that start a new message',
        )}
        ${toggle('searchSuggestions', 'Show search suggestions', 'What you type in the address bar is sent to the search engine')}
      </div>`,
    },
    {
      id: 'privacy',
      rows: `<div class="card">
        ${toggle('blockAds', 'Block ads and trackers', 'To let one site through, click the sliders in the address bar', 'shields adblock')}
        ${toggle('warnDangerous', 'Warn about dangerous sites', 'Sites known for phishing or malware. Checked on this computer.')}
        ${toggle('httpsOnly', 'Warn about unencrypted sites', 'Tries an encrypted connection first', 'https http secure')}
        ${row('Cookies on disk', '', {
          note: {
            keyring: isWindows
              ? 'Encrypted, with a key that only your Windows account can use.'
              : 'Encrypted, with a key in your system’s keyring.',
            weak: 'No keyring was found, so they are easy to decrypt. Turn on KWallet or GNOME Keyring to protect them.',
            off: 'Not encrypted in this development version.',
          }[p.cookies],
        })}
        ${row('Cookies and browsing data', '', { href: 'boogle://privacy', note: 'See and delete what sites have stored', words: 'clear history cache permissions' })}
      </div>`,
    },
    {
      id: 'permissions',
      rows: permissionsHtml(p),
    },
    {
      id: 'performance',
      rows: `<div class="card">${pick(
        'sleepAfter',
        'Put background tabs to sleep',
        [
          [15, 'After 15 minutes'],
          [30, 'After 30 minutes'],
          [60, 'After 1 hour'],
          [180, 'After 3 hours'],
          [0, 'Never'],
        ],
        'Saves memory. They load again when you go back to them.',
      )}
        ${toggle('homeMemory', 'Memory and cleaner on the new tab page', 'What boogle and your tabs use, with buttons to put tabs to sleep and to clean up', 'ram home')}</div>`,
    },
    {
      id: 'about',
      rows: `<div class="card">
        ${row('Boogle Woogle', '', { note: `Version ${p.version}` })}
        ${row(next ? 'Security update available' : 'Browser engine', '', {
          note: next
            ? `This is Electron ${current}, and ${next} is out.${ended ? ' Your version no longer gets security fixes.' : ''} In the boogle folder, run: pnpm --filter boogle update electron@${next} — then build and install the package again.`
            : `Electron ${current}${checked ? ', up to date' : ''}`,
          words: 'electron version update',
        })}
      </div>`,
    },
  ]
  const here = sections.find((x) => x.id === p.path) ?? (sections[0] as Section)
  return shell(
    here.id,
    `<div class="find">${icon('search')}<input type="search" placeholder="Search settings" aria-label="Search settings" value="${esc(p.query)}"></div>
${sections.map((x) => `<section id="${x.id}"><h2>${esc(ENTRIES[x.id].title)}</h2>${x.rows}</section>`).join('')}
<p id="none" class="muted" hidden>No settings match.</p>`,
    { title: 'Settings', style: STYLE, script: SCRIPT },
  )
}

const GOOGLE = `<svg class="engine" viewBox="0 0 48 48" aria-hidden="true" style="stroke:none"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>`
const ENGINE_COLOURS: Record<Settings['searchEngine'], string> = {
  duckduckgo: '#de5833',
  google: '#4285f4',
  brave: '#fb542b',
  startpage: '#6573ff',
  bing: '#0c8484',
}

/** The engine's own icon if we have it. We don't fetch one: that would tell the engine about you. */
function engineIcon(id: Settings['searchEngine'], stored: string | null): string {
  if (stored) return `<img class="engine" src="${esc(stored)}" alt="">`
  if (id === 'google') return GOOGLE
  return `<span class="engine letter" style="background:${ENGINE_COLOURS[id]}" aria-hidden="true">${SEARCH_ENGINES[id].name[0]}</span>`
}

/** What sites may do: everything for one site, or what has been answered for all of them. */
function permissionsHtml({ token, site, permissions }: SettingsPage): string {
  const name = (origin: string) => esc(origin.replace(/^https:\/\//, ''))
  const line = (origin: string, kind: PermissionKind, allow: boolean | undefined) => {
    const { label, icon: picture } = PERMISSIONS[kind]
    const now = allow === undefined ? 'ask' : allow ? 'allow' : 'block'
    const options = Object.entries({ ask: 'Ask', allow: 'Allow', block: 'Block' })
      .map(([v, text]) => `<option value="${v}"${v === now ? ' selected' : ''}>${text}</option>`)
      .join('')
    return post(
      token,
      'permission.set',
      `${hidden('origin', origin)}${hidden('kind', kind)}<label class="item" data-find="${esc(`${label} ${origin} site permissions`.toLowerCase())}"><span class="lead">${icon(picture)}${label}</span><select name="value" aria-label="${label} for ${name(origin)}">${options}</select></label>`,
      ' data-auto',
    )
  }
  const cards = permissions
    .map(({ origin, answers }) => {
      const kinds = site ? PermissionKind.options : answers.map((a) => a.kind)
      const rows = kinds.map((k) => line(origin, k, answers.find((a) => a.kind === k)?.allow))
      const more = site
        ? ''
        : row('All permissions of this site', '', {
            href: `boogle://settings/permissions?site=${encodeURIComponent(origin)}`,
            words: origin,
          })
      return `<h2>${name(origin)}</h2><div class="card">${rows.join('')}${more}</div>`
    })
    .join('')
  if (site)
    return `<a class="crumb" href="boogle://settings/permissions">${icon('back')}All sites</a>${cards}
      <p class="muted">Changes count from the next time the site asks. Reload pages that are open.</p>`
  return (
    cards ||
    `<div class="card">${row('No site has asked for anything yet', '', { note: 'When you allow or block something, like the camera or notifications, you can change it here.', words: 'camera microphone location notifications clipboard' })}</div>`
  )
}

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString('en')} ${n === 1 ? one : many}`

function importHtml({ token, sources, imported }: SettingsPage): string {
  if (!sources.length)
    return `<div class="card">${row('No other browser found', '', { note: 'Boogle looks for Brave, Chrome, Chromium, Edge and Vivaldi. For others, export the bookmarks to an HTML file there and import that on the bookmarks page.', words: 'import' })}
      ${row('Import from a file', '', { href: 'boogle://bookmarks' })}</div>`
  const part = (name: string, label: string, note: string) =>
    `<label class="item" data-find="${esc(`import ${label} ${note}`.toLowerCase())}"><span>${label}<small>${note}</small></span><input class="switch" type="checkbox" role="switch" name="${name}" checked></label>`
  let done = ''
  if (imported) {
    const news = [
      imported.bookmarks !== null ? plural(imported.bookmarks, 'new bookmark') : '',
      imported.visits !== null
        ? plural(imported.visits, 'new visit in the history', 'new visits in the history')
        : '',
      ...imported.settings,
    ].filter(Boolean)
    done = `<h2>Imported from ${esc(imported.from)}</h2><div class="card" role="status">
      ${row(news.length ? 'Done' : 'There was nothing to import', '', { note: news.join(', ') })}
      ${imported.failed.length ? row('Could not be read', '', { note: imported.failed.join(', ') }) : ''}
      ${imported.extensions.map((x) => row(x.name, '', { href: `https://chromewebstore.google.com/detail/${x.id}`, note: 'Extension: open its page and press “Add to Boogle” in the toolbar' })).join('')}
    </div>`
  }
  return `${post(
    token,
    'import.run',
    `<div class="card">
      <label class="item" data-find="import from browser ${esc(sources.map((x) => x.label.toLowerCase()).join(' '))}"><span>From</span>
        <select name="source">${sources.map((x) => `<option value="${esc(x.id)}">${esc(x.label)}</option>`).join('')}</select></label>
      ${part('bookmarks', 'Bookmarks', 'With their folders and icons. Ones you already have are left out.')}
      ${part('history', 'Browsing history', 'So the address bar knows the sites you visit')}
      ${part('settings', 'Settings', 'Search engine, suggestions, bookmarks bar, startup and zoom')}
      <div class="item"><span class="muted">Passwords and sign-ins stay where they are.</span><button>Import</button></div>
    </div>`,
  )}${done}`
}
