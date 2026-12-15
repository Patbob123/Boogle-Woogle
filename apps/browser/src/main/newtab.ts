import { protocol } from 'electron'
import { NEWTAB_URL } from './url'

// Static, script-free page: one search box that submits straight to the search engine.
const HTML = `<!doctype html>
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
</style></head>
<body><main><h1>Boogle Woogle</h1>
<form action="https://duckduckgo.com/" method="get">
<input name="q" placeholder="Search the web" autocomplete="off" autofocus></form></main></body></html>`

const CSP =
  "default-src 'none'; style-src 'unsafe-inline'; form-action https://duckduckgo.com; base-uri 'none'"

/** Must run before the app is ready. */
export function registerNewTabScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'boogle', privileges: { standard: true, secure: true } },
  ])
}

/** Serves boogle://newtab and nothing else. Run once the app is ready. */
export function handleNewTabScheme(): void {
  protocol.handle('boogle', (request) => {
    if (request.url.replace(/\/$/, '') !== NEWTAB_URL)
      return new Response('Not found', { status: 404 })
    return new Response(HTML, {
      headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': CSP },
    })
  })
}
