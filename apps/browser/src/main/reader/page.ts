import { createHash } from 'node:crypto'
import { esc } from '../pages/render'
import type { Article } from './reader'

const WORDS_PER_MINUTE = 230

const STYLE = `
  :root{--bg:var(--tint-solid);--muted:color-mix(in srgb,var(--text) 60%,transparent);--soft:color-mix(in srgb,var(--text) 8%,transparent)}
  body{margin:0;background:var(--bg);color:var(--text);font:19px/1.7 Charter,'Source Serif 4','Noto Serif',Georgia,serif}
  main{width:min(38em,88vw);margin:0 auto;padding:56px 0 96px;overflow-wrap:break-word}
  header{margin-bottom:40px;padding-bottom:22px;border-bottom:1px solid var(--soft)}
  header p{margin:0;color:var(--muted);font:14px/1.6 system-ui,sans-serif}
  h1{margin:8px 0 14px;font-size:1.9em;line-height:1.2}
  h2,h3,h4,h5,h6{margin:1.8em 0 .5em;line-height:1.3}
  a{color:var(--accent);text-underline-offset:3px;text-decoration-thickness:1px}
  img{max-width:100%;height:auto;border-radius:10px}
  figure{margin:1.8em 0}
  figcaption{margin-top:8px;color:var(--muted);font:14px/1.5 system-ui,sans-serif}
  blockquote{margin:1.5em 0;padding-left:1.1em;border-left:3px solid var(--accent);color:var(--muted)}
  pre,code,kbd,samp{font-family:ui-monospace,monospace;font-size:.85em}
  pre{overflow-x:auto;padding:16px;border-radius:10px;background:var(--soft);line-height:1.5}
  table{display:block;overflow-x:auto;border-collapse:collapse;font-size:.85em}
  th,td{padding:6px 12px;border:1px solid var(--soft);text-align:left}
  hr{border:0;border-top:1px solid var(--soft);margin:2em 0}
  @media print{:root{color-scheme:light;--bg:#fff;--text:#000;--muted:#555;--accent:#000;--soft:#ddd}main{width:auto;padding:0}}
`

/** No scripts, forms or frames, and no styles but our own, whatever the article contains. */
export const readerCsp = (themeStyle: string): string =>
  `default-src 'none'; img-src https: http: data:; style-src ${[STYLE, themeStyle].map((s) => `'sha256-${createHash('sha256').update(s).digest('base64')}'`).join(' ')}; form-action 'none'; base-uri 'none'; frame-ancestors 'none'`

export function readerHtml(a: Article): string {
  const minutes = Math.max(1, Math.round(a.words / WORDS_PER_MINUTE))
  const about = [a.byline, `${minutes} min read`].filter(Boolean).join(' · ')
  return `<!doctype html>
<html lang="${esc(a.lang)}"><head><meta charset="utf-8"><meta name="referrer" content="no-referrer"><title>${esc(a.title)}</title><style>${STYLE}</style></head>
<body><main dir="${esc(a.dir || 'auto')}"><header><p>${esc(a.site)}</p><h1>${esc(a.title)}</h1><p>${esc(about)}</p></header>
${a.content}</main></body></html>`
}
