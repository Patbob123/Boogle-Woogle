import { ICONS, type IconName } from '../../icons'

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
  a.button{padding:6px 14px;border:1px solid var(--field-hover);border-radius:999px;background:var(--field)}
  :is(button,a.button):hover{background:var(--field-hover)}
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
  .bar{display:flex;flex-wrap:wrap;gap:8px;margin-top:10px}
  .field{display:flex;align-items:center;justify-content:space-between;gap:16px;padding:10px 0}
`

const SHELL = `
  body{display:grid;grid-template-columns:220px minmax(0,1fr);min-height:100vh}
  aside{position:sticky;top:0;align-self:start;height:100vh;box-sizing:border-box;overflow:auto;padding:24px 12px;background:var(--field)}
  aside h1{margin:0 0 18px;padding:0 12px}
  aside a{display:flex;align-items:center;gap:14px;padding:10px 12px;border-radius:10px}
  aside a:hover{background:var(--field)}
  aside a[aria-current]{background:var(--field-hover);color:var(--accent)}
  aside hr{border:0;border-top:1px solid var(--field-hover);margin:12px}
  svg{flex:none;width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.3;stroke-linecap:round;stroke-linejoin:round}
  main{width:min(720px,100% - 48px)}
  @media (max-width:760px){
    body{grid-template-columns:56px minmax(0,1fr)}
    aside{padding:16px 6px} aside h1,aside a span{display:none} aside a{justify-content:center;padding:10px 0}
  }
`

export const hidden = (name: string, value: string | number) =>
  `<input type="hidden" name="${name}" value="${esc(String(value))}">`

export const icon = (name: IconName) =>
  `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`

interface Entry {
  title: string
  icon: IconName
  href: string
}
const setting = (id: string, title: string, icon: IconName): Entry => ({
  title,
  icon,
  href: `boogle://settings/${id}`,
})

/** Everything in the sidebar, in order. The settings page has a section for each address of its own. */
export const ENTRIES = {
  start: setting('start', 'Get started', 'rocket'),
  import: setting('import', 'Import', 'download'),
  appearance: setting('appearance', 'Appearance', 'palette'),
  buttons: setting('buttons', 'Window buttons', 'windowButtons'),
  search: setting('search', 'Search engine', 'search'),
  privacy: setting('privacy', 'Privacy and security', 'lock'),
  permissions: setting('permissions', 'Site permissions', 'tune'),
  performance: setting('performance', 'Performance', 'gauge'),
  bookmarks: { title: 'Bookmarks', icon: 'bookmarks', href: 'boogle://bookmarks' },
  history: { title: 'History', icon: 'history', href: 'boogle://history' },
  extensions: { title: 'Extensions', icon: 'extension', href: 'boogle://extensions' },
  about: setting('about', 'About Boogle Woogle', 'info'),
} satisfies Record<string, Entry>
export type EntryId = keyof typeof ENTRIES

/** A line comes before these. */
const GROUPS: EntryId[] = ['bookmarks', 'about']

/** A page with the sidebar, so every settings, bookmarks, history and extensions page leads to the others. */
export function shell(
  current: EntryId,
  body: string,
  o: { title?: string; style?: string; script?: string } = {},
): string {
  const links = (Object.keys(ENTRIES) as EntryId[])
    .map((id) => {
      const { title, icon: name, href } = ENTRIES[id]
      return `${GROUPS.includes(id) ? '<hr>' : ''}<a href="${href}" title="${esc(title)}"${id === current ? ' aria-current="page"' : ''}>${icon(name)}<span>${esc(title)}</span></a>`
    })
    .join('')
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${esc(o.title ?? ENTRIES[current].title)}</title><style>${CSS}${SHELL}${o.style ?? ''}</style></head>
<body data-section="${current}"><aside><h1>Settings</h1><nav aria-label="Settings">${links}</nav></aside>
<main>${body}</main>${o.script ? `<script>${o.script}</script>` : ''}</body></html>`
}
