import { spawn, spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { FiltersEngine } from '@ghostery/adblocker'
import {
  type ElectronApplication,
  _electron as electron,
  expect,
  type Locator,
  type Page,
  test,
} from '@playwright/test'

const onWindows = process.platform === 'win32'

/** Where downloads go: with no user-dirs config on Linux, Electron falls back to the home folder itself. */
const downloadsOf = (home: string) => (onWindows ? join(home, 'Downloads') : home)

/** What each boogle printed, to show when it doesn't come up. */
const printed = new WeakMap<ElectronApplication, string[]>()

/** Playwright starts boogle through a shell on Windows, and ending only that leaves boogle running. */
function end(proc: ReturnType<ElectronApplication['process']>): void {
  if (onWindows) spawnSync('taskkill', ['/pid', String(proc.pid), '/T', '/F'])
  else proc.kill('SIGKILL')
}

/** Windows lets go of a process's files a moment after it has ended. */
const removeHome = (home: string) =>
  rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })

/** Page views are windows to Playwright too; the chrome UI is the one loaded from the renderer bundle. */
async function chromeUi(app: ElectronApplication): Promise<Page> {
  for (let i = 0; i < 100; i++) {
    for (const w of app.windows()) if (w.url().includes('renderer/index.html')) return w
    await new Promise((r) => setTimeout(r, 100))
  }
  const inside = app.evaluate(({ BaseWindow, webContents }) => ({
    windows: BaseWindow.getAllWindows().map((w) => ({ visible: w.isVisible(), ...w.getBounds() })),
    contents: webContents.getAllWebContents().map((w) => `${w.getURL()} loading=${w.isLoading()}`),
  }))
  const late = new Promise((r) => setTimeout(r, 3000, 'no answer'))
  const state = await Promise.race([inside, late]).catch(String)
  throw new Error(
    `chrome UI never appeared
Playwright sees: ${JSON.stringify(app.windows().map((w) => w.url()))}
Boogle says: ${JSON.stringify(state)}
It printed:
${printed.get(app)?.join('').slice(-3000)}`,
  )
}

/** Every test gets its own home, so none of them touches the real boogle profile. */
async function launch(home: string, args: string[] = []): Promise<ElectronApplication> {
  // Fresh filter lists of our own, so tests never download the real ones.
  const dir = join(home, '.config', 'boogle')
  if (!existsSync(join(dir, 'adblock-2.bin'))) {
    mkdirSync(dir, { recursive: true })
    const engine = FiltersEngine.parse('/ads.js$script\n/track$ping\n###promo\n##.sponsored-box')
    writeFileSync(join(dir, 'adblock-2.bin'), engine.serialize())
  }
  // `pnpm test:packaged` runs the same tests on the packaged browser.
  const bin = process.env.BOOGLE_BIN
  // Tests must not ask for, or write to, the user's real keyring.
  const all = ['--password-store=basic', ...args]
  if (onWindows) {
    // Windows doesn't take the place of the profile from the environment.
    all.unshift(`--user-data-dir=${dir}`)
    // It looks for these in the home folder, and every real one has them.
    for (const d of ['AppData/Roaming', 'AppData/Local', 'Downloads'])
      mkdirSync(join(home, d), { recursive: true })
  }
  const app = await electron.launch({
    ...(bin ? { executablePath: resolve(bin), args: all } : { args: ['.', ...all] }),
    // As in real use; extension service workers don't get their APIs without it.
    chromiumSandbox: true,
    env: {
      ...process.env,
      HOME: home,
      XDG_CONFIG_HOME: join(home, '.config'),
      USERPROFILE: home,
      LOCALAPPDATA: join(home, 'AppData', 'Local'),
    },
  })
  const lines: string[] = []
  printed.set(app, lines)
  app.process().stdout?.on('data', (d) => lines.push(String(d)))
  app.process().stderr?.on('data', (d) => lines.push(String(d)))
  return app
}

/**
 * Under Playwright the process sometimes stays behind after boogle has finished quitting (all its own
 * shutdown code has run by then). 100 quits without Playwright never did that. Cause unknown.
 */
async function quit(app: ElectronApplication): Promise<void> {
  const proc = app.process()
  if (proc.exitCode !== null || proc.signalCode !== null) return
  const gone = new Promise((r) => proc.once('exit', r))
  const stuck = setTimeout(() => end(proc), 3000)
  void app.close().catch(() => {})
  await gone
  clearTimeout(stuck)
}

test('window opens, tabs open and close from the chrome UI', async () => {
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const app = await launch(home)
  try {
    const ui = await chromeUi(app)
    await expect(ui.getByRole('tab')).toHaveCount(1)
    await ui.getByLabel('New tab').click()
    await expect(ui.getByRole('tab')).toHaveCount(2)
    await ui.getByRole('tab').last().getByLabel('Close tab').click()
    await expect(ui.getByRole('tab')).toHaveCount(1)

    // The bars move the window, their controls don't, and an open popover gets every click.
    const region = (selector: string) =>
      ui
        .locator(selector)
        .first()
        .evaluate((e) => getComputedStyle(e).getPropertyValue('-webkit-app-region'))
    for (const bar of ['.top', '.strip', '.toolbar']) expect(await region(bar)).toBe('drag')
    for (const control of ['.tab', '.new', '.controls', '.omnibox', '.menu-btn'])
      expect(await region(control)).toBe('no-drag')
    await ui.getByRole('tab').click({ button: 'right' })
    await expect(ui.getByRole('menu')).toBeVisible()
    for (const bar of ['.top', '.toolbar']) expect(await region(bar)).toBe('no-drag')
  } finally {
    await quit(app)
    removeHome(home)
  }
})

test('new tab page loads and downloads are saved and listed', async () => {
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const dir = downloadsOf(home)
  const server = createServer((req, res) => {
    if (req.url === '/file.txt') {
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-disposition': 'attachment; filename="file.txt"',
      })
      res.end('hello')
    } else {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end('<title>local</title><a id=x href="boogle://newtab">x</a>')
    }
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  const app = await launch(home)
  try {
    const ui = await chromeUi(app)
    // The first tab is the built-in new tab page, whose address bar stays empty.
    await expect(
      ui.getByText('Search or enter address').or(ui.getByPlaceholder('Search or enter address')),
    ).toBeVisible()
    expect(
      app.windows().some((w) => w.url() === 'boogle://newtab/' || w.url() === 'boogle://newtab'),
    ).toBe(true)

    await saveWithoutAsking(app, ui)
    await go(ui, `http://127.0.0.1:${port}/file.txt`)

    await expect(ui.getByLabel('Downloads')).toBeVisible()
    await expect.poll(() => existsSync(join(dir, 'file.txt'))).toBe(true)
    expect(readFileSync(join(dir, 'file.txt'), 'utf8')).toBe('hello')

    await ui.getByLabel('Downloads').click()
    await expect(ui.getByRole('button', { name: 'Folder' })).toBeVisible()
  } finally {
    await quit(app)
    server.close()
    removeHome(home)
  }
})

/** Turns off the question where each download goes: the system's dialog would wait for a person. */
async function saveWithoutAsking(app: ElectronApplication, ui: Page): Promise<void> {
  await go(ui, 'boogle://settings/start')
  const box = (await pageAt(app, 'boogle://settings')).locator('#askDownload input[type=checkbox]')
  await expect(box).toBeChecked()
  await box.uncheck()
  await expect(box).not.toBeChecked()
}

test('downloads ask where to, and so does Save image as, also for images a page made itself', async () => {
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  )
  const referers: (string | undefined)[] = []
  const server = createServer((req, res) => {
    if (req.url === '/cat.png') {
      referers.push(req.headers.referer)
      res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' })
      return res.end(png)
    }
    if (req.url === '/notes.zip') {
      res.writeHead(200, { 'content-type': 'application/zip' })
      return res.end('zip')
    }
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end(`<a href="/notes.zip">zip</a><style>img{width:80px;height:80px;display:block}</style><img id=web src="/cat.png">
<img id=data src="data:image/png;base64,${png.toString('base64')}"><img id=blob>
<script>fetch(document.getElementById('data').src).then(r=>r.blob()).then(b=>{document.getElementById('blob').src=URL.createObjectURL(b)})</script>`)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  const app = await launch(home)
  try {
    const ui = await chromeUi(app)
    await go(ui, url)
    const page = await pageAt(app, url)
    // Stands in for the user and the system's dialog, which only opens when nobody has set a path.
    await app.evaluate(({ Menu, session }, dir) => {
      const g = globalThis as unknown as { asked: string[]; answer: string | null }
      g.asked = []
      Menu.prototype.popup = function () {
        this.items.find((i) => i.label.startsWith('Save image'))?.click()
      }
      session.defaultSession.on('will-download', (_e, item) => {
        if (item.getSavePath()) return
        g.asked.push(item.getSaveDialogOptions().defaultPath ?? '')
        if (g.answer) item.setSavePath(`${dir}/${g.answer}`)
        else item.cancel()
      })
    }, home)
    const answer = (name: string | null) =>
      app.evaluate((_e, n) => {
        ;(globalThis as unknown as { answer: string | null }).answer = n
      }, name)
    const asked = () =>
      app.evaluate(() => (globalThis as unknown as { asked: string[] }).asked.length)

    await answer(null)
    await page.locator('#web').click({ button: 'right' })
    await expect.poll(asked).toBe(1)
    await ui.waitForTimeout(300)
    await expect(ui.getByLabel('Downloads')).toHaveCount(0)

    let n = 1
    for (const id of ['web', 'data', 'blob']) {
      await answer(`my ${id}.png`)
      await page.locator(`#${id}`).click({ button: 'right' })
      await expect.poll(asked, id).toBe(++n)
      const file = join(home, `my ${id}.png`)
      await expect.poll(() => existsSync(file) && readFileSync(file).equals(png), id).toBe(true)
    }
    const names = await app.evaluate(() => (globalThis as unknown as { asked: string[] }).asked)
    expect(names[1]).toBe(join(downloadsOf(home), 'cat.png'))
    for (const name of names) expect(name).toMatch(/\.png$/)
    expect(referers.at(-1)).toBe(url)
    // Any other download asks too, until that is turned off.
    await answer('renamed.zip')
    await page.locator('a').click()
    await expect.poll(() => existsSync(join(home, 'renamed.zip'))).toBe(true)
    await ui.getByLabel('Downloads').click()
    await expect(ui.getByText('renamed.zip')).toBeVisible()
    await expect(ui.getByText('my blob.png')).toBeVisible()
  } finally {
    await quit(app)
    server.close()
    removeHome(home)
  }
})

test('the developer tools open on the page, also from the address bar', async () => {
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const app = await launch(home)
  try {
    await chromeUi(app)
    await pageAt(app, 'boogle://newtab')
    await app.evaluate(({ webContents }) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().includes('renderer'))
      wc?.sendInputEvent({ type: 'keyDown', keyCode: 'I', modifiers: ['control', 'shift'] })
    })
    const open = () =>
      app.evaluate(({ webContents }) =>
        webContents
          .getAllWebContents()
          .filter((w) => w.isDevToolsOpened())
          .map((w) => w.getURL()),
      )
    await expect.poll(open).toEqual([expect.stringContaining('boogle://newtab')])
    expect(await app.evaluate(({ Menu }) => Menu.getApplicationMenu())).toBeNull()
  } finally {
    await quit(app)
    removeHome(home)
  }
})

/** Which view the keyboard goes to: the browser's own UI, or a page's address. */
function keyboardIn(app: ElectronApplication): Promise<string> {
  return app.evaluate(({ webContents }) => {
    const url = webContents.getFocusedWebContents()?.getURL() ?? 'nothing'
    return url.includes('renderer/index.html') ? 'chrome' : url
  })
}

test('a new tab puts the cursor in the address bar, and opening a page moves it there @alone', async () => {
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end('<title>local</title>hello')
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  const app = await launch(home)
  try {
    const ui = await chromeUi(app)
    const address = ui.locator('.omnibox input')
    await expect(address).toBeFocused()
    await ui.getByLabel('New tab').click()
    await expect(ui.getByRole('tab')).toHaveCount(2)
    await expect(ui.locator('.loading')).toHaveCount(0)
    // Long enough for the page to take the cursor, if it were going to.
    await ui.waitForTimeout(500)
    await expect(address).toBeFocused()
    expect(await keyboardIn(app)).toBe('chrome')

    await address.fill(site)
    await address.press('Enter')
    await expect.poll(() => keyboardIn(app)).toBe(site)
  } finally {
    await quit(app)
    server.close()
    removeHome(home)
  }
})

test('tabs show icons, also before a restored tab has loaded; holding reload offers a hard one @relaunch', async () => {
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const caching: (string | undefined)[] = []
  const server = createServer((req, res) => {
    if (req.url === '/icon') {
      // A header that keeps other sites, and so the chrome UI, from embedding it.
      res.writeHead(200, { 'cross-origin-resource-policy': 'same-origin' })
      res.end('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>')
      return
    }
    caching.push(req.headers['cache-control'])
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end('<title>local</title><link rel="icon" href="/icon">hello')
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  let app = await launch(home)
  try {
    const ui = await chromeUi(app)
    await expect(ui.getByRole('tab').locator('svg').first()).toBeVisible()
    await ui.locator('.omnibox input').fill(site)
    await ui.locator('.omnibox input').press('Enter')
    await expect(ui.getByRole('tab').locator('img')).toHaveAttribute('src', /^data:image\/svg/)

    const before = caching.length
    await expect(ui.getByLabel('Reload')).toBeVisible()
    await ui.getByLabel('Reload').click({ delay: 700 })
    await expect(ui.getByRole('menu')).toBeVisible()
    expect(caching.length).toBe(before)
    await ui.getByRole('menuitem', { name: 'Hard reload' }).click()
    await expect(ui.getByRole('menu')).toHaveCount(0)
    await expect.poll(() => caching.length).toBe(before + 1)
    expect(caching.at(-1)).toBe('no-cache')

    // Leave the site in a background tab, which a restart doesn't load.
    await ui.getByLabel('New tab').click()
    await expect(ui.getByRole('tab')).toHaveCount(2)
    await ui.waitForTimeout(600)
    await quit(app)
    const loads = caching.length
    app = await launch(home)
    const again = await chromeUi(app)
    await expect(again.locator('.tab.asleep img')).toHaveAttribute('src', /^data:image\/svg/)
    expect(caching.length).toBe(loads)
  } finally {
    await quit(app)
    server.close()
    removeHome(home)
  }
})

test('a slow tab icon survives the page changing its address, but not a new page', async () => {
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const svg = (name: string) => `<svg xmlns="http://www.w3.org/2000/svg" id="${name}"/>`
  const server = createServer((req, res) => {
    if (req.url?.startsWith('/icon-')) {
      setTimeout(() => res.end(svg(req.url as string)), 700)
      return
    }
    res.setHeader('content-type', 'text/html')
    // /moving does what YouTube does: new address, same page, while the icon is still on its way.
    res.end(
      req.url === '/moving'
        ? '<title>moving</title><link rel="icon" href="/icon-a"><script>onload=()=>setTimeout(()=>history.replaceState(0,"","/moved"),300)</script>'
        : '<title>plain</title><link rel="icon" href="data:,">',
    )
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const app = await launch(home)
  try {
    const ui = await chromeUi(app)
    const icon = ui.getByRole('tab').locator('img')
    await go(ui, `${site}/moving`)
    await expect(ui.locator('.display')).toContainText('/moved')
    await expect(icon).toHaveAttribute('src', /^data:image\/svg/)

    // Leave for another site (by name) before the icon arrives: it isn't that site's.
    await go(ui, `${site}/moving`)
    await expect(ui.getByRole('tab')).toContainText('moving')
    await go(ui, `${site.replace('127.0.0.1', 'localhost')}/plain`)
    await expect(ui.getByRole('tab')).toContainText('plain')
    await ui.waitForTimeout(1000)
    await expect(icon).toHaveCount(0)
  } finally {
    await quit(app)
    server.close()
    removeHome(home)
  }
})

test('reader mode, saving a page as PDF, and viewing one', async () => {
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const text =
    'This sentence is part of a long enough article, with commas, and with words. '.repeat(8)
  let pdf = Buffer.alloc(0)
  const server = createServer((req, res) => {
    if (req.url === '/doc.pdf') {
      res.writeHead(200, { 'content-type': 'application/pdf' })
      res.end(pdf)
    } else if (req.url === '/article') {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end(`<title>A story</title><nav>Menu</nav><article><h1>A story</h1><p>${text}</p>
        <p onclick="document.title='hacked'">${text}<a href="javascript:alert(1)">bad link</a> <a href="/next">good link</a></p>
        <p>${text}<img src="/ads.js" onerror="document.title='hacked'"></p><script>1</script><p>${text}</p></article>`)
    } else {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end('<title>Short</title>Not an article')
    }
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const app = await launch(home)
  try {
    const ui = await chromeUi(app)
    const open = async (path: string) => {
      if (await ui.locator('.display').count()) await ui.locator('.display').click()
      await ui.locator('.omnibox input').fill(site + path)
      await ui.locator('.omnibox input').press('Enter')
    }
    await open('/short')
    await expect(ui.getByRole('tab', { name: 'Short' })).toBeVisible()
    await expect(ui.getByLabel('Reader mode')).toHaveCount(0)

    await open('/article')
    await ui.getByLabel('Reader mode').click()
    await expect(ui.getByLabel('Leave reader mode')).toBeVisible()
    await expect(ui.locator('.display')).toContainText('/article')
    const reader = app.windows().find((w) => w.url().startsWith('boogle://reader/')) as Page
    await expect(reader.getByRole('heading', { name: 'A story' })).toBeVisible()
    await expect(reader.getByText('Menu')).toHaveCount(0)
    await expect(reader.getByText('good link')).toHaveAttribute('href', `${site}/next`)
    await expect(reader.getByText('bad link')).not.toHaveAttribute('href', /./)
    expect(await reader.locator('[onclick], [onerror], script').count()).toBe(0)
    expect(await reader.locator('main').evaluate((e) => getComputedStyle(e).fontSize)).toBe('19px')

    const file = join(home, 'story.pdf')
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath })
    }, file)
    // It closes when its window loses focus, which parallel test windows cause.
    await expect(async () => {
      if (!(await ui.getByRole('menu').isVisible()))
        await ui.getByLabel('Menu', { exact: true }).click()
      await ui.getByRole('menuitem', { name: 'Save page as PDF' }).click({ timeout: 500 })
    }).toPass({ timeout: 10_000 })
    await expect
      .poll(() => existsSync(file) && readFileSync(file).toString('latin1', 0, 5))
      .toBe('%PDF-')

    await ui.getByLabel('Leave reader mode').click()
    await expect(ui.getByLabel('Reader mode', { exact: true })).toBeVisible()

    // PDFs open in the tab instead of being downloaded.
    pdf = readFileSync(file)
    await open('/doc.pdf')
    await expect
      .poll(() =>
        app.evaluate(({ webContents }) =>
          webContents
            .getAllWebContents()
            .some((w) =>
              w.mainFrame.framesInSubtree.some((f) =>
                f.url.includes('mhjfbmdgcfjbbpaeojofohoefgiehjai'),
              ),
            ),
        ),
      )
      .toBe(true)
    await expect(ui.getByLabel('Downloads')).toHaveCount(0)
  } finally {
    await quit(app)
    server.close()
    removeHome(home)
  }
})

/** Playwright's own key events skip the main-process shortcut handler, so send them the way a real keyboard does. */
async function shortcut(app: ElectronApplication, key: string, modifiers: string[]) {
  await app.evaluate(
    ({ webContents }, [k, mods]) => {
      const wc = webContents
        .getAllWebContents()
        .find((w) => w.getURL().includes('renderer/index.html'))
      if (!wc) return
      wc.focus()
      const m = mods as ('control' | 'shift')[]
      wc.sendInputEvent({ type: 'keyDown', keyCode: k as string, modifiers: m })
      wc.sendInputEvent({ type: 'keyUp', keyCode: k as string, modifiers: m })
    },
    [key, modifiers] as const,
  )
}

async function go(ui: Page, url: string) {
  if (await ui.locator('.display').count()) await ui.locator('.display').click()
  await ui.locator('input').fill(url)
  await ui.locator('input').press('Enter')
}

test('a shortcut moves the playing video into its own window and back', async () => {
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end(`<title>Video</title><canvas></canvas><video muted></video><script>
      const canvas = document.querySelector('canvas'), video = document.querySelector('video')
      const draw = canvas.getContext('2d')
      setInterval(() => { draw.fillStyle = 'hsl(' + Date.now() % 360 + ' 90% 50%)'; draw.fillRect(0, 0, 300, 150) }, 30)
      video.srcObject = canvas.captureStream()
      video.play()</script>`)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  const app = await launch(home)
  try {
    const ui = await chromeUi(app)
    await ui.locator('.omnibox input').fill(site)
    await ui.locator('.omnibox input').press('Enter')
    await expect(ui.getByRole('tab', { name: 'Video' })).toBeVisible()
    const page = app.windows().find((w) => w.url() === site) as Page
    await page.waitForFunction(() => (document.querySelector('video')?.readyState ?? 0) > 2)
    const floating = () => page.evaluate(() => document.pictureInPictureElement !== null)
    await shortcut(app, 'P', ['control', 'shift'])
    await expect.poll(floating).toBe(true)
    await shortcut(app, 'P', ['control', 'shift'])
    await expect.poll(floating).toBe(false)
  } finally {
    await quit(app)
    server.close()
    removeHome(home)
  }
})

test('find in page, zoom, error page and a second window', async () => {
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end('<title>local</title><body>needle one needle two needle three</body>')
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const app = await launch(home)
  try {
    const ui = await chromeUi(app)
    await go(ui, `http://127.0.0.1:${port}/`)
    await expect(ui.getByRole('tab').first()).toContainText('local')

    // Find: Ctrl+F opens the bar, typing counts matches.
    await shortcut(app, 'F', ['control'])
    await ui.getByPlaceholder('Find in page').fill('needle')
    await expect(ui.getByText('1/3')).toBeVisible()
    await ui.keyboard.press('Enter')
    await expect(ui.getByText('2/3')).toBeVisible()
    await ui.keyboard.press('Escape')
    await expect(ui.getByPlaceholder('Find in page')).toHaveCount(0)

    // Zoom is shown as a pill and resets on click.
    await shortcut(app, '=', ['control'])
    await expect(ui.getByTitle('Reset zoom')).toHaveText('110%')
    await ui.getByTitle('Reset zoom').click()
    await expect(ui.getByTitle('Reset zoom')).toHaveCount(0)

    // Right-click Back lists earlier pages; picking one goes there.
    await go(ui, `http://127.0.0.1:${port}/second`)
    await expect(ui.locator('.display')).toContainText('/second')
    await ui.getByLabel('Back').click({ button: 'right' })
    await ui.locator('.hist button').first().click()
    await expect(ui.locator('.display')).not.toContainText('/second')

    // A failed load becomes an error page, and the address bar keeps the failed URL.
    await go(ui, 'http://127.0.0.1:1/')
    await expect
      .poll(() => app.windows().some((w) => w.url().startsWith('boogle://error')))
      .toBe(true)
    await expect(ui.locator('.display')).toContainText('127.0.0.1:1')

    // Ctrl+N opens a second window.
    await shortcut(app, 'N', ['control'])
    await expect
      .poll(() => app.windows().filter((w) => w.url().includes('renderer/index.html')).length)
      .toBe(2)
  } finally {
    await quit(app)
    server.close()
    removeHome(home)
  }
})

/** The page view currently showing a URL that starts with `prefix`. */
/** Open the site popover. It closes when its window loses focus, which parallel test windows cause. */
async function siteInfo(ui: Page, text: string) {
  await expect(async () => {
    await ui.getByLabel('Site information').click()
    await expect(ui.getByText(text)).toBeVisible({ timeout: 1000 })
  }).toPass({ timeout: 10_000 })
}

async function pageAt(app: ElectronApplication, prefix: string): Promise<Page> {
  await expect.poll(() => app.windows().some((w) => w.url().startsWith(prefix))).toBe(true)
  return app.windows().find((w) => w.url().startsWith(prefix)) as Page
}

test('history is recorded and removable, settings persist @relaunch', async () => {
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end('<title>Remember me</title>hi')
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  let app = await launch(home)
  try {
    let ui = await chromeUi(app)
    await go(ui, `http://127.0.0.1:${port}/`)
    await expect(ui.getByRole('tab').first()).toContainText('Remember me')

    await shortcut(app, 'H', ['control'])
    const history = await pageAt(app, 'boogle://history')
    await expect(history.getByText('Remember me')).toBeVisible()
    await history.getByRole('button', { name: 'Remove' }).click()
    await expect(history.getByText('Nothing here yet.')).toBeVisible()

    await go(ui, 'boogle://settings/search')
    const settings = await pageAt(app, 'boogle://settings')
    await settings.locator('#searchEngine select').selectOption('brave')
    await expect(settings.locator('#searchEngine select')).toHaveValue('brave')

    await quit(app)
    app = await launch(home)
    ui = await chromeUi(app)
    await go(ui, 'boogle://settings/search')
    const again = await pageAt(app, 'boogle://settings')
    await expect(again.locator('#searchEngine select')).toHaveValue('brave')
  } finally {
    await quit(app)
    server.close()
    removeHome(home)
  }
})

test('bookmarks: Ctrl+D, editor, bar, menus, order, import', async () => {
  const server = createServer((req, res) => {
    if (req.url === '/icon') return void res.end('<svg xmlns="http://www.w3.org/2000/svg"/>')
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end(`<title>Page ${req.url}</title><link rel="icon" href="/icon">hi`)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const file = join(home, 'export.html')
  const many = Array.from({ length: 30 }, (_, i) => `<DT><A HREF="${site}/m${i}">Many ${i}</A>`)
  writeFileSync(file, `<DL><p>${many.join('')}</DL>`)
  const app = await launch(home)
  try {
    const ui = await chromeUi(app)
    // Native menus can't be clicked from here, so keep the last one that opened.
    await app.evaluate(({ Menu }) => {
      Menu.prototype.popup = function () {
        ;(globalThis as unknown as { menu: Electron.Menu }).menu = this
      }
    })
    const menu = () =>
      app.evaluate(() =>
        (globalThis as unknown as { menu: Electron.Menu }).menu.items.map((i) => i.label),
      )
    const pick = (label: string) =>
      app.evaluate((_e, l) => {
        const { items } = (globalThis as unknown as { menu: Electron.Menu }).menu
        // biome-ignore lint/suspicious/noExplicitAny: Electron types click as a bare Function.
        ;(items.find((i) => i.label === l) as any).click({}, undefined, undefined)
      }, label)
    const bar = ui.locator('.bookmarks .list button')
    const editor = ui.getByRole('form', { name: 'Bookmark' })

    // The bar is there from the start, and Ctrl+D fills it.
    await expect(ui.getByText('Press Ctrl+D to keep a page here')).toBeVisible()
    await go(ui, `${site}/a`)
    await expect(ui.getByRole('tab').first()).toContainText('Page /a')
    await expect(ui.getByRole('tab').locator('img')).toHaveCount(1)
    await shortcut(app, 'D', ['control'])
    await expect(editor).toContainText('Bookmark added')
    await expect(bar).toHaveText(['Page /a'])
    await expect(bar.locator('img')).toHaveAttribute('src', /^data:image/)
    await expect(editor.getByLabel('Name')).toBeFocused()
    await ui.keyboard.type('First')
    await ui.keyboard.press('Enter')
    await expect(editor).toHaveCount(0)
    await expect(bar).toHaveText(['First'])

    // Without a name only the icon is left.
    await shortcut(app, 'D', ['control'])
    await editor.getByLabel('Name').fill('')
    await ui.keyboard.press('Enter')
    await expect(bar).toHaveText([''])
    await expect(bar.locator('img')).toBeVisible()
    await expect(bar).toHaveAccessibleName(`${site}/a`)

    // Again changes that one instead of removing it; Escape forgets the changes, a click elsewhere doesn't.
    await shortcut(app, 'D', ['control'])
    await expect(editor).toContainText('Edit bookmark')
    await ui.keyboard.type('Nope')
    await ui.keyboard.press('Escape')
    await expect(editor).toHaveCount(0)
    await ui.getByLabel('Edit bookmark').click()
    await editor.getByLabel('Name').fill('Renamed')
    await ui.mouse.click(300, 500)
    await expect(bar).toHaveText(['Renamed'])

    for (const p of ['b', 'c']) {
      await go(ui, `${site}/${p}`)
      await expect(ui.getByRole('tab').first()).toContainText(`Page /${p}`)
      await ui.getByLabel('Bookmark this page').click()
      await editor.getByRole('button', { name: 'Done' }).click()
    }
    await expect(bar).toHaveText(['Renamed', 'Page /b', 'Page /c'])

    // Order, by dragging.
    await bar.nth(2).dragTo(bar.nth(0))
    await expect(bar).toHaveText(['Page /c', 'Renamed', 'Page /b'])
    await bar.nth(0).dragTo(bar.nth(2))
    await expect(bar).toHaveText(['Renamed', 'Page /b', 'Page /c'])

    // Click, middle click and the right-click menu.
    await bar.nth(1).click()
    await expect(ui.locator('.display')).toContainText('/b')
    await bar.nth(0).click({ button: 'middle' })
    await expect(ui.getByRole('tab')).toHaveCount(2)
    await expect(ui.locator('.display')).toContainText('/b')
    await bar.nth(2).click({ button: 'right' })
    await expect.poll(menu).toContain('Remove')
    await pick('Remove')
    await expect(bar).toHaveText(['Renamed', 'Page /b'])

    // Favourites are on the new tab page.
    await ui.getByLabel('New tab').click()
    const fresh = await pageAt(app, 'boogle://newtab')
    await expect(fresh.locator('.tile').first()).toHaveText('Renamed')

    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
    }, file)
    await go(ui, 'boogle://bookmarks')
    const manager = await pageAt(app, 'boogle://bookmarks')
    await manager.getByRole('button', { name: /Import/ }).click()
    await expect(bar).toHaveText(['Renamed', 'Page /b', 'Imported'])

    // Into a folder: by dragging, and with the editor.
    await bar.nth(0).dragTo(bar.nth(2))
    await expect(bar).toHaveText(['Page /b', 'Imported'])
    await bar.nth(1).click()
    await expect.poll(async () => (await menu()).at(-1)).toBe('Renamed')
    await bar.nth(0).click({ button: 'right' })
    await expect.poll(menu).toContain('Edit…')
    await pick('Edit…')
    await editor.getByLabel('Folder').selectOption({ index: 1 })
    await editor.getByRole('button', { name: 'Done' }).click()
    await expect(bar).toHaveText(['Imported'])
  } finally {
    await quit(app)
    server.close()
    removeHome(home)
  }
})

test('bookmarks that do not fit on the bar are in a menu', async () => {
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const app = await launch(home)
  try {
    const ui = await chromeUi(app)
    await app.evaluate(({ app: a, Menu }) => {
      Menu.prototype.popup = function () {
        ;(globalThis as unknown as { menu: Electron.Menu }).menu = this
      }
      const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
      const db = new DatabaseSync(`${a.getPath('userData')}/boogle.sqlite`)
      const add = db.prepare('INSERT INTO bookmarks (title, url, position) VALUES (?, ?, ?)')
      for (let i = 1; i <= 30; i++) add.run(`Bookmark ${i}`, `https://b${i}.example/`, i)
      db.close()
    })
    // Off and on again, which sends the bar.
    await shortcut(app, 'B', ['control', 'shift'])
    await expect(ui.locator('.bookmarks')).toHaveCount(0)
    await shortcut(app, 'B', ['control', 'shift'])
    await ui.getByLabel('More bookmarks').click()
    const labels = await app.evaluate(() =>
      (globalThis as unknown as { menu: Electron.Menu }).menu.items.map((i) => i.label),
    )
    const hidden = await ui.locator('.bookmarks .list button[inert]').allInnerTexts()
    expect(labels.length).toBeGreaterThan(5)
    expect(labels.at(-1)).toBe('Bookmark 30')
    expect(labels).toEqual(hidden.map((t) => t.trim()))
  } finally {
    await quit(app)
    removeHome(home)
  }
})

test('omnibox suggests pages from history', async () => {
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end('<title>Zanzibar notes</title>hi')
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const app = await launch(home)
  try {
    const ui = await chromeUi(app)
    // Keep the test offline: no search-engine suggestions.
    await go(ui, 'boogle://settings/search')
    const settings = await pageAt(app, 'boogle://settings')
    await settings.getByLabel(/Show search suggestions/).uncheck()
    await expect(settings.getByLabel(/Show search suggestions/)).not.toBeChecked()

    await go(ui, `http://127.0.0.1:${port}/notes`)
    await expect(ui.getByRole('tab').first()).toContainText('Zanzibar notes')
    await go(ui, 'boogle://history')
    await pageAt(app, 'boogle://history')
    await expect(ui.locator('.display')).toContainText('boogle://history')

    await ui.locator('.display').click()
    await ui.locator('input').fill('')
    await ui.locator('input').pressSequentially('zanzi')
    await expect(ui.getByRole('option')).toContainText('Zanzibar notes')
    await ui.locator('input').press('ArrowDown')
    await ui.locator('input').press('Enter')
    await expect(ui.locator('.display')).toContainText('/notes')
    await expect(ui.getByRole('option')).toHaveCount(0)
  } finally {
    await quit(app)
    server.close()
    removeHome(home)
  }
})

for (const how of ['quit', 'crash'] as const) {
  test(`tabs come back after a ${how} @relaunch`, async () => {
    const server = createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end(`<title>page ${req.url}</title>hi`)
    })
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
    const port = (server.address() as AddressInfo).port
    const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
    let app = await launch(home)
    try {
      let ui = await chromeUi(app)
      await go(ui, `http://127.0.0.1:${port}/one`)
      await expect(ui.getByRole('tab').first()).toContainText('page /one')
      await ui.getByLabel('New tab').click()
      await expect(ui.getByRole('tab')).toHaveCount(2)
      await go(ui, `http://127.0.0.1:${port}/two`)
      await expect(ui.getByRole('tab').last()).toContainText('page /two')

      if (how === 'crash') {
        await new Promise((r) => setTimeout(r, 1500))
        const proc = app.process()
        const gone = new Promise((r) => proc.once('exit', r))
        end(proc)
        await gone
      } else await quit(app)

      app = await launch(home)
      ui = await chromeUi(app)
      await expect(ui.getByRole('tab')).toHaveCount(2)
      await expect(ui.getByRole('tab').first()).toContainText('page /one')
      await expect(ui.locator('.display')).toContainText('/two')
      // The background tab hasn't loaded yet; showing it loads it.
      expect(app.windows().some((w) => w.url().endsWith('/one'))).toBe(false)
      await ui.getByRole('tab').first().click()
      await pageAt(app, `http://127.0.0.1:${port}/one`)
    } finally {
      await quit(app)
      server.close()
      removeHome(home)
    }
  })
}

test('a permission request waits for an answer, is remembered and can be reset', async () => {
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end(
      '<title>asking</title><script>Notification.requestPermission().then(r => document.title = "got " + r)</script>',
    )
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const app = await launch(home)
  try {
    const ui = await chromeUi(app)
    const tab = ui.getByRole('tab').first()
    await go(ui, `http://127.0.0.1:${port}/`)
    const prompt = ui.getByRole('alertdialog')
    await expect(prompt).toContainText('Notifications')
    await expect(tab).toContainText('asking')
    await prompt.getByRole('button', { name: 'Block' }).click()
    await expect(prompt).toHaveCount(0)
    await expect(tab).toContainText('got denied')

    await ui.getByLabel('Reload').click()
    await expect(tab).toContainText('got denied')
    await expect(prompt).toHaveCount(0)

    await siteInfo(ui, 'Notifications: blocked')
    await ui.getByRole('button', { name: 'Reset Notifications' }).click()
    await expect(ui.getByText('Notifications: blocked')).toHaveCount(0)
    await ui.keyboard.press('Escape')

    await ui.getByLabel('Reload').click()
    await expect(prompt).toBeVisible()
    await prompt.getByRole('button', { name: 'Allow' }).click()
    await expect(tab).toContainText('got granted')
  } finally {
    await quit(app)
    server.close()
    removeHome(home)
  }
})

test('private windows share nothing with the profile; cookies can be removed', async () => {
  const seen: (string | undefined)[] = []
  const server = createServer((req, res) => {
    if (req.url === '/private') seen.push(req.headers.cookie)
    if (req.url?.endsWith('.zip'))
      return res.writeHead(200, { 'content-type': 'application/zip' }).end('zip')
    res.writeHead(200, {
      'content-type': 'text/html',
      ...(req.url === '/set' ? { 'set-cookie': 'who=me; Max-Age=3600' } : {}),
    })
    res.end(`<title>page ${req.url}</title>hi`)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  let app = await launch(home)
  try {
    let ui = await chromeUi(app)
    await go(ui, `http://127.0.0.1:${port}/set`)
    await expect(ui.getByRole('tab').first()).toContainText('page /set')

    await shortcut(app, 'N', ['control', 'shift'])
    const uis = () => app.windows().filter((w) => w.url().includes('renderer/index.html'))
    await expect.poll(() => uis().length).toBe(2)
    const priv = uis().find((w) => w !== ui) as Page
    await expect(priv.getByText('Private')).toBeVisible()
    await go(priv, `http://127.0.0.1:${port}/private`)
    await expect(priv.getByRole('tab').first()).toContainText('page /private')
    expect(seen).toEqual([undefined])

    // Its downloads aren't listed anywhere else, and those of other windows not in it.
    await saveWithoutAsking(app, ui)
    await go(ui, `http://127.0.0.1:${port}/normal.zip`)
    await go(priv, `http://127.0.0.1:${port}/secret.zip`)
    const names = (w: Page) => w.locator('.pop .name')
    for (const w of [ui, priv]) await w.getByLabel('Downloads').click()
    await expect(names(ui)).toHaveText(['normal.zip'])
    await expect(names(priv)).toHaveText(['secret.zip'])
    await expect.poll(() => existsSync(join(downloadsOf(home), 'secret.zip'))).toBe(true)
    await ui.keyboard.press('Escape')
    await priv.keyboard.press('Escape')

    await go(ui, 'boogle://history')
    const history = await pageAt(app, 'boogle://history')
    await expect(history.getByText('page /set')).toBeVisible()
    await expect(history.getByText('page /private')).toHaveCount(0)

    await go(ui, 'boogle://privacy')
    const privacy = await pageAt(app, 'boogle://privacy')
    await expect(privacy.getByText('1 cookie')).toBeVisible()
    await privacy.getByRole('button', { name: 'Remove' }).click()
    await expect(privacy.getByText('No cookies.')).toBeVisible()
    await privacy.getByRole('button', { name: 'Clear' }).click()
    await go(ui, 'boogle://history')
    const cleared = await pageAt(app, 'boogle://history')
    await expect(cleared.getByText('Nothing here yet.')).toBeVisible()

    await quit(app)
    app = await launch(home)
    ui = await chromeUi(app)
    await expect.poll(() => uis().length).toBe(1)
    await expect(ui.getByText('Private')).toHaveCount(0)
  } finally {
    await quit(app)
    server.close()
    removeHome(home)
  }
})

test('ads are blocked, counted and hidden, and a site can be let through', async () => {
  const asked: string[] = []
  const server = createServer((req, res) => {
    asked.push(req.url ?? '')
    if (req.url === '/ads.js') {
      res.writeHead(200, { 'content-type': 'text/javascript' })
      res.end('document.title = "ad ran"')
      return
    }
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end(
      `<title>clean</title><p>article</p><div id="promo">promo</div>
      <div class="sponsored-box">sponsored</div><script src="/ads.js"></script>`,
    )
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  let app = await launch(home)
  try {
    let ui = await chromeUi(app)
    const site = `http://127.0.0.1:${port}/`
    await go(ui, site)
    await expect(ui.getByText('1 blocked')).toBeVisible()
    await expect(ui.getByRole('tab').first()).toContainText('clean')
    expect(asked).not.toContain('/ads.js')
    let page = await pageAt(app, site)
    await expect(page.getByText('article')).toBeVisible()
    await expect(page.getByText('promo')).toBeHidden()
    await expect(page.getByText('sponsored')).toBeHidden()

    // The count belongs to the page, so a reload starts it again.
    await ui.getByLabel('Reload').click()
    await expect.poll(() => asked.filter((u) => u === '/').length).toBe(2)
    await expect(ui.getByText('1 blocked')).toBeVisible()

    await siteInfo(ui, 'Ads and trackers blocked: 1')
    await ui.getByLabel('Block ads here').click()
    await expect(ui.getByRole('tab').first()).toContainText('ad ran')
    await expect(ui.getByText('1 blocked')).toHaveCount(0)
    await expect(ui.getByText('Ads allowed')).toBeVisible()
    await expect(page.getByText('promo')).toBeVisible()

    // Remembered after a restart, and reversible.
    await quit(app)
    app = await launch(home)
    ui = await chromeUi(app)
    // The new tab page has the total from before the restart, and its clock may run.
    await ui.getByLabel('New tab').click()
    const start = await pageAt(app, 'boogle://newtab')
    await expect(start.locator('dd').last()).toHaveText('2')
    expect(await start.evaluate('typeof tick')).toBe('function')
    await ui.getByRole('tab').last().getByLabel('Close tab').click()
    await go(ui, site)
    await expect(ui.getByRole('tab').first()).toContainText('ad ran')
    await siteInfo(ui, 'Ad blocking is off for this site')
    await ui.getByLabel('Block ads here').click()
    await expect(ui.getByText('1 blocked')).toBeVisible()
    page = await pageAt(app, site)
    await expect(page.getByText('promo')).toBeHidden()

    // What a page still sends while the next one opens isn't counted for the next one.
    await page.evaluate(() => addEventListener('pagehide', () => navigator.sendBeacon('/track')))
    await go(ui, `http://localhost:${port}/next`)
    await expect(ui.locator('.display')).toContainText('localhost')
    await ui.waitForTimeout(600)
    await expect(ui.locator('.blocked')).toHaveText('1 blocked')
    expect(asked).not.toContain('/track')
  } finally {
    await quit(app)
    server.close()
    removeHome(home)
  }
})

test('an unpacked extension: add, content script, button, popup, tabs, turn off, restart', async () => {
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end('<title>Host page</title><body>hi</body>')
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const folder = join(import.meta.dirname, 'fixtures', 'extension')
  let app = await launch(home)
  try {
    let ui = await chromeUi(app)
    await app.evaluate(({ dialog }, path) => {
      const g = globalThis as unknown as { asked: string }
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
      dialog.showMessageBox = async (o: unknown) => {
        g.asked = JSON.stringify(o)
        return { response: 1, checkboxChecked: false }
      }
    }, folder)
    await go(ui, 'boogle://extensions')
    const manage = await pageAt(app, 'boogle://extensions')
    await manage.getByRole('button', { name: /Add an unpacked/ }).click()
    await expect(manage.getByText('Version 1.2.3')).toBeVisible()
    const asked = await app.evaluate(() => (globalThis as unknown as { asked: string }).asked)
    expect(asked).toContain('Read and change your data on 127.0.0.1')

    // The library's preload must not reach web pages.
    const preloads = await app.evaluate(({ session }) =>
      session.defaultSession.getPreloadScripts().filter((s) => s.type === 'frame'),
    )
    expect(preloads.map((p) => p.matches)).toEqual([['chrome-extension://*/*']])

    // Page -> content script -> service worker -> badge.
    await ui.getByLabel('New tab').click()
    await go(ui, site)
    const page = await pageAt(app, site)
    await expect(page.locator('body')).toHaveAttribute('data-extension', 'worker says hi')
    const button = ui.getByRole('button', { name: 'Test button' })
    await expect(button).toContainText('7')

    // The popup is inside our window, can use chrome.tabs, and can open its own pages.
    const windows = await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length)
    await button.click()
    const popup = await pageAt(app, 'chrome-extension://')
    await expect(popup.getByText('active: Host page')).toBeVisible()
    expect(await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length)).toBe(windows)
    // Electron doesn't report preferred sizes while Playwright is attached, so report one ourselves
    // and check that the card takes it and stays inside the window.
    await app.evaluate(({ webContents }) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().endsWith('/popup.html'))
      wc?.emit('preferred-size-changed', {}, { width: 256, height: 140 })
    })
    const card = await app.evaluate(({ BaseWindow }) => {
      const w = BaseWindow.getAllWindows()[0]
      const b = w?.contentView.children.at(-1)?.getBounds()
      return b && { ...b, room: (w?.getContentSize()[0] ?? 0) - b.x - b.width }
    })
    expect(card).toMatchObject({ width: 256, height: 140 })
    expect(card?.room).toBeGreaterThanOrEqual(0)
    await popup.getByRole('button', { name: 'Open options' }).click()
    await expect(ui.getByRole('tab').last()).toContainText('Test options')
    await expect(ui.getByRole('tab')).toHaveCount(3)

    // A web page can't navigate itself to an extension's page.
    const options = app
      .windows()
      .find((w) => w.url().endsWith('/options.html'))
      ?.url()
    await page.evaluate((u) => location.assign(u as string), options)
    await page.waitForTimeout(300)
    expect(page.url()).toBe(site)

    if (process.env.BOOGLE_BIN) return // See @relaunch in playwright.config.ts.

    // Still there after a restart; restored background tabs stay unloaded.
    await quit(app)
    app = await launch(home)
    ui = await chromeUi(app)
    await expect(ui.getByRole('button', { name: 'Test button' })).toBeVisible()
    await expect(ui.getByRole('tab')).toHaveCount(3)
    expect(app.windows().filter((w) => w.url() === site)).toHaveLength(0)

    await go(ui, 'boogle://extensions')
    const again = await pageAt(app, 'boogle://extensions')
    await again.getByRole('button', { name: 'Turn off' }).click()
    await expect(ui.getByRole('button', { name: 'Test button' })).toHaveCount(0)
    await again.getByRole('button', { name: 'Remove' }).click()
    await expect(again.getByText('No extensions yet.')).toBeVisible()
    expect(existsSync(join(folder, 'manifest.json'))).toBe(true)
  } finally {
    await quit(app)
    server.close()
    removeHome(home)
  }
})

test('colours follow the theme file while running, and the settings', async () => {
  test.skip(onWindows, 'There is no theme.conf on Windows')
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const file = join(home, '.config', 'theme', 'theme.conf')
  mkdirSync(join(home, '.config', 'theme'), { recursive: true })
  const conf = (accent: string) =>
    writeFileSync(file, `background=#001020\nforeground=#e0f0ff\naccent=${accent}\n`)
  conf('#11aa22')
  const app = await launch(home)
  try {
    const ui = await chromeUi(app)
    const colour = (p: Page, name: string) =>
      p
        .evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n), name)
        // The settings page loads again after each change; the polls below then ask again.
        .catch(() => '')
    await expect.poll(() => colour(ui, '--accent')).toBe('#11aa22')
    const newtab = await pageAt(app, 'boogle://newtab')
    expect(await colour(newtab, '--accent')).toBe('#11aa22')

    conf('#cc3300')
    await expect.poll(() => colour(ui, '--accent')).toBe('#cc3300')
    await expect.poll(() => colour(newtab, '--accent')).toBe('#cc3300')

    await go(ui, 'boogle://settings/appearance')
    const settings = await pageAt(app, 'boogle://settings')
    await settings.locator('#theme select').selectOption('light')
    await expect.poll(() => colour(ui, '--text')).toBe('#2b1b38')
    await expect.poll(() => colour(settings, '--text')).toBe('#2b1b38')
    await expect
      .poll(() => settings.evaluate(() => matchMedia('(prefers-color-scheme: light)').matches))
      .toBe(true)
  } finally {
    await quit(app)
    removeHome(home)
  }
})

test('a changed setting reaches new tab pages that are already open, in every window', async () => {
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const app = await launch(home)
  try {
    const ui = await chromeUi(app)
    await pageAt(app, 'boogle://newtab')
    await ui.getByLabel('New tab', { exact: true }).click()
    await app.evaluate(({ webContents }) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().includes('renderer'))
      wc?.sendInputEvent({ type: 'keyDown', keyCode: 'N', modifiers: ['control'] })
    })
    const open = () => app.windows().filter((p) => p.url().startsWith('boogle://newtab'))
    await expect.poll(() => open().length).toBe(3)
    /** How clear the sky is and which search engine is used, on every open new tab page. */
    const seen = () =>
      Promise.all(
        open().map((p) =>
          p
            .evaluate(() => [
              getComputedStyle(document.documentElement).getPropertyValue('--clear').trim(),
              new URL(document.querySelector('form')?.action ?? '').hostname,
            ])
            .catch(() => []),
        ),
      )
    await go(ui, 'boogle://settings/appearance')
    const settings = await pageAt(app, 'boogle://settings')
    await expect.poll(async () => (await seen()).map(([clear]) => clear)).toEqual(['0.28', '0.28'])
    await settings.locator('#windowOpacity select').selectOption('100')
    await expect.poll(async () => (await seen()).map(([clear]) => clear)).toEqual(['1', '1'])
    await go(ui, 'boogle://settings/search')
    await settings.locator('#searchEngine select').selectOption('google')
    await expect
      .poll(async () => (await seen()).map(([, host]) => host))
      .toEqual(['www.google.com', 'www.google.com'])
  } finally {
    await quit(app)
    removeHome(home)
  }
})

test('compact mode hides the bars until they are wanted @alone', async () => {
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end('<title>local</title><p>some words</p>')
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  const app = await launch(home)
  try {
    const ui = await chromeUi(app)
    /** Where the page is, and whether the bars' view or the page is on top. */
    const stack = () =>
      app.evaluate(({ BaseWindow }) => {
        const views = BaseWindow.getAllWindows()[0]?.contentView.children as
          | Electron.WebContentsView[]
          | undefined
        const isUi = (v?: Electron.WebContentsView) =>
          !!v?.webContents.getURL().includes('renderer/index.html')
        return {
          y: views?.find((v) => !isUi(v))?.getBounds().y,
          top: isUi(views?.at(-1)) ? 'bars' : 'page',
        }
      })
    const shown = () => ui.locator('.bars').evaluate((e) => getComputedStyle(e).opacity === '1')
    const shortcut = (keyCode: string, modifiers: ('control' | 'alt')[]) =>
      app.evaluate(
        ({ webContents }, input) => {
          const wc = webContents.getAllWebContents().find((w) => w.getURL().includes('renderer'))
          wc?.sendInputEvent({ type: 'keyDown', ...input })
        },
        { keyCode, modifiers },
      )

    // The new tab page keeps its bars.
    await shortcut('C', ['control', 'alt'])
    await ui.waitForTimeout(200)
    expect(await shown()).toBe(true)
    expect(await stack()).toEqual({ y: 106, top: 'page' })
    // So a button says that it is on, and a line shows where hidden bars are.
    const indicator = ui.getByLabel('Compact mode is on')
    await expect(indicator).toBeVisible()
    await expect(ui.locator('.handle')).toHaveCount(0)

    await go(ui, url)
    await expect.poll(stack).toEqual({ y: 8, top: 'page' })
    await expect.poll(shown).toBe(false)
    await expect(ui.locator('.handle')).toBeVisible()
    if (process.env.BOOGLE_SHOTS)
      await ui.screenshot({ path: join(process.env.BOOGLE_SHOTS, 'compact.png') })

    // The mouse brings them out, and they stay while it is on them, also after switching tabs.
    await ui.mouse.move(400, 3)
    await expect.poll(stack).toEqual({ y: 8, top: 'bars' })
    expect(await shown()).toBe(true)
    await ui.mouse.move(400, 50)
    await ui.getByRole('tab').click({ button: 'right' })
    await ui.getByRole('menuitem', { name: 'Duplicate' }).click()
    await expect(ui.getByRole('tab')).toHaveCount(2)
    await ui.mouse.move(400, 3)
    await expect.poll(stack).toEqual({ y: 8, top: 'bars' })
    await ui.getByRole('tab').first().click()
    await expect(ui.getByRole('tab').first()).toHaveAttribute('aria-selected', 'true')
    // Restacking views makes Chromium report where the desktop's real cursor is; ours is still here.
    // That report can come late, so keep saying so.
    for (let i = 0; i < 6; i++) {
      await ui.mouse.move(400 + i, 50)
      await ui.waitForTimeout(60)
    }
    expect(await stack()).toEqual({ y: 8, top: 'bars' })
    await ui.mouse.move(400, 300)
    await expect.poll(stack).toEqual({ y: 8, top: 'page' })
    expect(await shown()).toBe(false)

    // So does the keyboard.
    await shortcut('L', ['control'])
    await expect.poll(stack).toEqual({ y: 8, top: 'bars' })
    await expect(ui.locator('.omnibox input')).toBeFocused()
    await ui.keyboard.press('Escape')
    await expect.poll(stack).toEqual({ y: 8, top: 'page' })
    await shortcut('F', ['control'])
    await expect.poll(stack).toEqual({ y: 8, top: 'bars' })
    await expect(ui.getByPlaceholder('Find in page')).toBeFocused()
    await ui.keyboard.press('Escape')
    await expect.poll(stack).toEqual({ y: 8, top: 'page' })

    await shortcut('C', ['control', 'alt'])
    await expect.poll(stack).toEqual({ y: 106, top: 'page' })
    await expect.poll(shown).toBe(true)
  } finally {
    await quit(app)
    server.close()
    removeHome(home)
  }
})

test('idle background tabs sleep and wake up as they were', async () => {
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end(`<title>page ${req.url}</title><textarea></textarea><div style="height:5000px"></div>`)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const app = await launch(home)
  try {
    const ui = await chromeUi(app)
    const tab = (n: number) => ui.getByRole('tab').nth(n)
    const open = (path: string) => app.windows().some((w) => w.url().endsWith(path))
    await go(ui, `${site}/one`)
    await expect(tab(0)).toContainText('page /one')
    await go(ui, `${site}/two`)
    await expect(tab(0)).toContainText('page /two')
    // Chromium notes the scroll position a moment later.
    const state = () =>
      app.evaluate(({ webContents }) => {
        const wc = webContents.getAllWebContents().find((w) => w.getURL().endsWith('/two'))
        const nav = wc?.navigationHistory
        return nav?.getEntryAtIndex(nav.getActiveIndex()).pageState
      })
    const before = await state()
    await (await pageAt(app, `${site}/two`)).evaluate(() => scrollTo(0, 1200))
    await expect.poll(state).not.toBe(before)
    await ui.getByLabel('New tab').click()
    // Another site, so that it doesn't share a process with the first tab.
    const other = site.replace('127.0.0.1', 'localhost')
    await go(ui, `${other}/draft`)
    await expect(tab(1)).toContainText('page /draft')
    await (await pageAt(app, `${other}/draft`)).locator('textarea').fill('not sent yet')
    await ui.getByLabel('New tab').click()
    await expect(ui.locator('.asleep')).toHaveCount(0)

    const pid = await app.evaluate(({ webContents }) =>
      webContents
        .getAllWebContents()
        .find((w) => w.getURL().endsWith('/two'))
        ?.getOSProcessId(),
    )
    const running = () =>
      app.evaluate(({ app: a }, p) => a.getAppMetrics().some((m) => m.pid === p), pid)
    expect(await running()).toBe(true)

    // Two hours later. Switching tabs also looks for idle ones.
    await app.evaluate(() => {
      const now = Date.now
      Date.now = () => now() + 2 * 3_600_000
    })
    await ui.getByLabel('New tab').click()
    await expect(tab(0)).toHaveClass(/asleep/)
    await expect(tab(0)).toContainText('page /two')
    expect(open('/two')).toBe(false)
    await expect.poll(running).toBe(false)
    // What the user typed is never thrown away.
    await expect(tab(1)).not.toHaveClass(/asleep/)
    expect(open('/draft')).toBe(true)

    await tab(0).click()
    const woken = await pageAt(app, `${site}/two`)
    await expect(tab(0)).not.toHaveClass(/asleep/)
    await expect.poll(() => woken.evaluate(() => scrollY)).toBe(1200)
    await ui.getByLabel('Back').click()
    await expect(tab(0)).toContainText('page /one')
    await expect(ui.getByLabel('Reload')).toBeVisible()
  } finally {
    await quit(app)
    server.close()
    removeHome(home)
  }
})

/** Uses the real Chrome Web Store, so it only runs when asked: `BOOGLE_LIVE=1 pnpm test:e2e -g "Web Store"`. */
test('Chrome Web Store: add, update, approve an update, remove', async () => {
  test.skip(!process.env.BOOGLE_LIVE, 'needs the internet')
  test.setTimeout(240_000)
  const BITWARDEN = 'nngceckbapebfimnlniiiahkandclblb'
  const DARK_READER = 'eimadpbcbfnmbkopoojfekhnkhdbieeh'
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const dir = (id: string) => join(home, '.config', 'boogle', 'Extensions', id)
  const copies = (id: string) => (existsSync(dir(id)) ? readdirSync(dir(id)) : [])
  /** Make the installed copy look older than it is. */
  const age = (id: string, change: (m: Record<string, unknown>) => void) => {
    const file = join(dir(id), copies(id)[0] as string, 'manifest.json')
    const m = JSON.parse(readFileSync(file, 'utf8'))
    change(m)
    writeFileSync(file, JSON.stringify({ ...m, version: '0.0.1' }))
  }
  const start = async () => {
    const app = await launch(home)
    const ui = await chromeUi(app)
    await app.evaluate(({ dialog }) => {
      const g = globalThis as unknown as { asked: string[] }
      g.asked = []
      dialog.showErrorBox = (...a) => void g.asked.push(`error: ${a.join(' ')}`)
      dialog.showMessageBox = async (o: unknown) => {
        g.asked.push(JSON.stringify(o))
        return { response: 1, checkboxChecked: false }
      }
    })
    return { app, ui }
  }
  const asked = (app: ElectronApplication) =>
    app.evaluate(() => (globalThis as unknown as { asked: string[] }).asked)

  let { app, ui } = await start()
  try {
    for (const [slug, id] of [
      ['bitwarden', BITWARDEN],
      ['dark-reader', DARK_READER],
    ]) {
      await go(ui, `https://chromewebstore.google.com/detail/${slug}/${id}`)
      await ui.getByRole('button', { name: 'Add to Boogle' }).click({ timeout: 20_000 })
      await expect(ui.getByRole('button', { name: 'Added' })).toBeVisible({ timeout: 60_000 })
    }
    const prompts = await asked(app)
    expect(prompts).toHaveLength(2)
    expect(prompts[0]).toContain('Add “Bitwarden')
    // The unpacked copies keep the IDs they have in the store.
    const ids = await app.evaluate(({ session }) =>
      session.defaultSession.extensions.getAllExtensions().map((e) => e.id),
    )
    expect(ids.sort()).toEqual([DARK_READER, BITWARDEN].sort())

    await quit(app)
    age(DARK_READER, () => {})
    age(BITWARDEN, (m) => {
      m.permissions = []
    })
    ;({ app, ui } = await start())
    // The first check is a minute after startup.
    await expect.poll(() => copies(DARK_READER).length, { timeout: 120_000 }).toBe(2)
    await expect.poll(() => copies(BITWARDEN).length, { timeout: 60_000 }).toBe(2)
    await expect
      .poll(
        async () => {
          await go(ui, 'boogle://extensions')
          const p = await pageAt(app, 'boogle://extensions')
          return p.getByRole('button', { name: /wants more access/ }).count()
        },
        { timeout: 30_000 },
      )
      .toBe(1)

    await quit(app)
    ;({ app, ui } = await start())
    await go(ui, 'boogle://extensions')
    const manage = await pageAt(app, 'boogle://extensions')
    // Dark Reader updated by itself; Bitwarden waits for approval.
    await expect(manage.getByText('Version 0.0.1')).toHaveCount(1)
    await expect.poll(() => copies(DARK_READER).length).toBe(1)
    await manage.getByRole('button', { name: /wants more access/ }).click()
    await expect(manage.getByText('Version 0.0.1')).toHaveCount(0)
    expect((await asked(app)).join()).toContain('Update “Bitwarden')
    await expect.poll(() => copies(BITWARDEN).length).toBe(1)

    await manage.getByRole('button', { name: 'Remove' }).first().click()
    await manage.getByRole('button', { name: 'Remove' }).first().click()
    await expect(manage.getByText('No extensions yet.')).toBeVisible()
    await expect.poll(() => [...copies(BITWARDEN), ...copies(DARK_READER)]).toEqual([])
  } finally {
    await quit(app)
    removeHome(home)
  }
})

test('links from other programs open in the running browser', async () => {
  const server = createServer((req, res) => {
    res.setHeader('content-type', 'text/html')
    res.end(`<title>page ${req.url}</title>`)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const app = await launch(home, [`${base}/first`])
  try {
    const ui = await chromeUi(app)
    // The link takes the place of the new tab page.
    await expect(ui.getByRole('tab')).toHaveCount(1)
    await expect(ui.getByRole('tab', { name: 'page /first' })).toBeVisible()

    /** What the desktop does for a link: start boogle again, which hands over and quits. */
    const again = async (...args: string[]) => {
      const bin = process.env.BOOGLE_BIN
      const program = bin ? resolve(bin) : (createRequire(import.meta.url)('electron') as string)
      const profile = onWindows ? [`--user-data-dir=${join(home, '.config', 'boogle')}`] : []
      const child = spawn(program, [...(bin ? [] : ['.']), ...profile, ...args], {
        env: { ...process.env, HOME: home, XDG_CONFIG_HOME: join(home, '.config') },
        stdio: 'ignore',
      })
      await new Promise((r) => child.on('exit', r))
    }
    const windows = () => app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length)

    // Electron on Windows doesn't start with anything after an address. Windows only ever passes one.
    await again(`${base}/second`, ...(onWindows ? [] : ['file:///etc/passwd']))
    await expect(ui.getByRole('tab')).toHaveCount(2)
    await expect(ui.getByRole('tab', { name: 'page /second' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    expect(await windows()).toBe(1)

    await again('--private-window')
    await expect.poll(windows).toBe(2)
    // A private window never gets links from other programs.
    await again(`${base}/third`)
    await expect(ui.getByRole('tab')).toHaveCount(3)
    await again()
    await expect.poll(windows).toBe(3)
  } finally {
    await quit(app)
    server.close()
    removeHome(home)
  }
})

test('unencrypted and dangerous sites get a warning first, and programs a question', async () => {
  const asked: string[] = []
  const server = createServer((req, res) => {
    asked.push(`${req.headers.host?.split(':')[0]}${req.url}`)
    if (req.url === '/setup.sh') {
      res.writeHead(200, { 'content-type': 'application/octet-stream' })
      res.end('echo hi')
      return
    }
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end('<title>plain page</title><p>hello</p><a href="/setup.sh">get</a>')
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const dir = join(home, '.config', 'boogle')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'dangerous-sites.txt'), 'bad.example')
  const app = await launch(home, ['--host-resolver-rules=MAP *.example 127.0.0.1'])
  try {
    const ui = await chromeUi(app)
    await saveWithoutAsking(app, ui)
    const tab = ui.getByRole('tab').first()

    // The server speaks no TLS, so the upgrade fails. Nothing is sent in the clear before a yes.
    await go(ui, `http://plain.example:${port}/`)
    let warning = await pageAt(app, 'boogle://error')
    await expect(warning.getByText('This site isn’t encrypted')).toBeVisible()
    await expect(ui.locator('.display')).toContainText('plain.example')
    await ui.getByLabel('Reload').click()
    await expect(warning.getByText('This site isn’t encrypted')).toBeVisible()
    expect(asked).toEqual([])
    await warning.getByText('Open it anyway').click()
    await expect(tab).toContainText('plain page')
    // The yes was for that site only.
    await go(ui, `http://other.example:${port}/`)
    warning = await pageAt(app, 'boogle://error')
    await expect(warning.getByText('other.example')).toBeVisible()
    await warning.getByText('Back to safety').click()
    await pageAt(app, 'boogle://newtab')
    expect(asked.some((a) => a.startsWith('other.example'))).toBe(false)

    await go(ui, `http://www.bad.example:${port}/`)
    warning = await pageAt(app, 'boogle://error')
    await expect(warning.getByText('This site may be dangerous')).toBeVisible()
    // Going on past the danger still leaves the missing encryption.
    await warning.getByText('Open it anyway').click()
    await expect(warning.getByText('This site isn’t encrypted')).toBeVisible()
    expect(asked.some((a) => a.includes('bad.example'))).toBe(false)
    await warning.getByText('Open it anyway').click()
    await expect(tab).toContainText('plain page')

    // A script is saved like any file, but opening it takes a yes.
    await app.evaluate(({ shell }) => {
      const g = globalThis as unknown as { log: string[] }
      g.log = []
      shell.openPath = async (path) => {
        g.log.push(path)
        return ''
      }
    })
    const log = () => app.evaluate(() => (globalThis as unknown as { log: string[] }).log)
    // The popover closes when its window loses focus, which parallel test windows cause.
    const openIt = () =>
      expect(async () => {
        if (!(await ui.getByText('Can run programs').isVisible()))
          await ui.getByLabel('Downloads').click({ timeout: 1000 })
        await expect(ui.getByText('Came over an unencrypted connection')).toBeVisible({
          timeout: 500,
        })
        await ui.getByRole('button', { name: 'Open', exact: true }).click({ timeout: 500 })
      }).toPass({ timeout: 10_000 })
    const page = await pageAt(app, `http://www.bad.example:${port}/`)
    await page.getByText('get').click()
    await expect.poll(() => existsSync(join(downloadsOf(home), 'setup.sh'))).toBe(true)
    await openIt()
    await expect(question(ui, 'Open setup.sh?')).toContainText(
      'It came from www.bad.example. The connection was not encrypted',
    )
    await reply(ui, 'Open setup.sh?', 'Cancel')
    expect(await log()).toEqual([])
    await openIt()
    await reply(ui, 'Open setup.sh?', 'Open anyway')
    await expect.poll(log).toEqual([join(downloadsOf(home), 'setup.sh')])

    // The settings page says how things stand, and the warning can be turned off.
    await go(ui, 'boogle://settings/privacy')
    const settings = await pageAt(app, 'boogle://settings')
    await expect(settings.locator('#warnDangerous input')).toBeChecked()
    await settings.locator('#httpsOnly input').uncheck()
    await expect(settings.locator('#httpsOnly input')).not.toBeChecked()
    await go(ui, `http://other.example:${port}/`)
    await expect.poll(() => asked.some((a) => a.startsWith('other.example'))).toBe(true)
  } finally {
    await quit(app)
    server.close()
    removeHome(home)
  }
})

test('the menu, settings in sections with a search, and importing from Brave', async () => {
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const brave = onWindows
    ? join(home, 'AppData', 'Local', 'BraveSoftware', 'Brave-Browser', 'User Data')
    : join(home, '.config', 'BraveSoftware', 'Brave-Browser')
  mkdirSync(join(brave, 'Default'), { recursive: true })
  const json = (name: string, v: unknown) => writeFileSync(join(brave, name), JSON.stringify(v))
  json('Local State', { profile: { info_cache: { Default: { name: 'Me' } } } })
  json('Default/Bookmarks', {
    roots: {
      bookmark_bar: {
        children: [
          { type: 'url', name: 'From Brave', url: 'https://a.example/' },
          {
            type: 'folder',
            name: 'Work',
            children: [{ type: 'url', name: 'B', url: 'https://b.example/' }],
          },
        ],
      },
    },
  })
  json('Default/Preferences', {
    default_search_provider_data: { template_url_data: { url: '{google:baseURL}search?q=' } },
  })
  const history = new DatabaseSync(join(brave, 'Default', 'History'))
  history.exec(`CREATE TABLE urls (id INTEGER PRIMARY KEY, url, title, hidden);
    CREATE TABLE visits (id INTEGER PRIMARY KEY, url, visit_time, transition);
    INSERT INTO urls VALUES (1, 'https://a.example/', 'Seen in Brave', 0);
    INSERT INTO visits VALUES (1, 1, ${BigInt(Date.now() + 11_644_473_600_000) * 1000n}, 1)`)
  history.close()

  const app = await launch(home)
  // For looking at: BOOGLE_SHOTS=folder pnpm test:e2e -g "the menu"
  const shot = async (page: Page, name: string) => {
    const dir = process.env.BOOGLE_SHOTS
    if (dir) await page.screenshot({ path: join(dir, `${name}.png`) })
  }
  try {
    const ui = await chromeUi(app)
    // It closes when its window loses focus, which parallel test windows cause.
    const menu = (item: string) =>
      expect(async () => {
        if (!(await ui.getByRole('menu').isVisible())) await ui.getByLabel('Menu').click()
        await ui.getByRole('menuitem', { name: item }).click({ timeout: 500 })
      }).toPass({ timeout: 10_000 })
    await expect(async () => {
      if (!(await ui.getByRole('menu').isVisible())) await ui.getByLabel('Menu').click()
      await ui.getByLabel('Zoom in').click({ timeout: 500 })
      await expect(ui.getByTitle('Back to 100%')).not.toHaveText('100%', { timeout: 500 })
    }).toPass({ timeout: 10_000 })
    await ui.getByTitle('Back to 100%').click()
    await expect(ui.getByTitle('Back to 100%')).toHaveText('100%')
    await shot(ui, 'menu')
    await menu('Downloads')
    await expect(ui.getByText('No downloads yet.')).toBeVisible()

    await menu('Settings')
    const settings = await pageAt(app, 'boogle://settings')
    await expect(settings.getByRole('heading', { name: 'Get started' })).toBeVisible()
    await expect(settings.locator('#compact')).toBeHidden()
    await shot(settings, 'settings')
    await settings.getByRole('link', { name: 'Appearance' }).click()
    await expect(settings.locator('#compact')).toBeVisible()
    await expect(settings.locator('#searchEngine')).toBeHidden()
    await shot(settings, 'appearance')

    // The search looks through every section, and a change made from there keeps it.
    const box = settings.getByLabel('Search settings')
    await box.fill('duck')
    await expect(settings.locator('#searchEngine')).toBeVisible()
    await expect(settings.locator('#compact')).toBeHidden()
    await settings.locator('#searchEngine select').selectOption('bing')
    await expect.poll(() => settings.url()).toContain('?q=duck#searchEngine')
    await expect(settings.locator('#searchEngine select')).toHaveValue('bing')
    await expect(box).toHaveValue('duck')
    await shot(settings, 'search')
    await box.fill('zzz')
    await expect(settings.getByText('No settings match.')).toBeVisible()
    await box.fill('')
    await expect(settings.locator('#compact')).toBeVisible()

    // The pages next to the settings have the same sidebar, so there is always a way back.
    const sidebar = settings.getByRole('navigation', { name: 'Settings' })
    for (const name of ['History', 'Extensions', 'Bookmarks']) {
      await sidebar.getByRole('link', { name }).click()
      await expect(settings.getByRole('heading', { name, exact: true })).toBeVisible()
      await expect(sidebar.locator('[aria-current]')).toHaveText(name)
      await shot(settings, `page-${name}`)
    }
    await settings.getByRole('link', { name: 'Import from another browser' }).click()
    await expect(settings.getByRole('heading', { name: 'Import', exact: true })).toBeVisible()
    await sidebar.getByRole('link', { name: 'Privacy' }).click()
    await settings.getByRole('link', { name: 'Cookies and browsing data' }).click()
    await expect(sidebar.locator('[aria-current]')).toHaveText('Privacy and security')
    await shot(settings, 'page-privacy')

    await sidebar.getByRole('link', { name: 'Get started' }).click()
    await settings.getByRole('link', { name: 'Import bookmarks and settings' }).click()
    await settings.getByRole('button', { name: 'Import' }).click()
    await expect(settings.getByRole('status')).toContainText(
      '2 new bookmarks, 1 new visit in the history, search engine: Google',
    )
    await shot(settings, 'import')
    await expect(ui.getByText('From Brave')).toBeVisible()
    await settings.getByRole('button', { name: 'Import' }).click()
    await expect(settings.getByRole('status')).toContainText('0 new bookmarks')
    await go(ui, 'boogle://history')
    await expect((await pageAt(app, 'boogle://history')).getByText('Seen in Brave')).toBeVisible()
  } finally {
    await quit(app)
    removeHome(home)
  }
})

test('the site popover, permissions in the settings, and tabs up to the top edge', async () => {
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'a=1; Max-Age=999' })
    res.end(
      '<title>page</title><script>addEventListener("click", () => Notification.requestPermission().then(r => document.title = r))</script>hello',
    )
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const app = await launch(home)
  const shot = async (page: Page, name: string) => {
    const dir = process.env.BOOGLE_SHOTS
    if (dir) await page.screenshot({ path: join(dir, `${name}.png`) })
  }
  try {
    const ui = await chromeUi(app)
    const tabs = ui.getByRole('tab')
    await go(ui, `${site}/`)
    await expect(tabs.first()).toContainText('page')
    const page = await pageAt(app, site)
    await page.getByText('hello').click()
    await ui.getByRole('alertdialog').getByRole('button', { name: 'Allow' }).click()
    await expect(tabs.first()).toContainText('granted')

    await siteInfo(ui, 'Notifications: allowed')
    await ui.waitForTimeout(500)
    await shot(ui, 'site')
    await ui.getByText('Cookies and site data').click()
    await expect(ui.getByText('This site can read 1 cookie.')).toBeVisible()
    await ui.getByLabel('Back to site information').click()
    await ui.getByLabel('Notifications', { exact: true }).click()
    await expect(ui.getByText('Notifications: blocked')).toBeVisible()
    // Everything can be set right there, without leaving the tab.
    await ui.getByText('Site settings').click()
    const choice = (kind: string, answer: string) =>
      ui.getByRole('radiogroup', { name: kind }).getByRole('radio', { name: answer })
    await expect(choice('Notifications', 'Block')).toBeChecked()
    await expect(choice('Microphone', 'Ask')).toBeChecked()
    await choice('Microphone', 'Allow').click()
    await expect(choice('Microphone', 'Allow')).toBeChecked()
    await expect(ui.getByText('Reload the page to use this')).toBeVisible()
    await ui.waitForTimeout(500)
    await shot(ui, 'site-settings')
    await choice('Microphone', 'Ask').click()
    await expect(choice('Microphone', 'Ask')).toBeChecked()
    await ui.getByText('Open in Settings').click()

    const settings = await pageAt(app, 'boogle://settings/permissions')
    const answer = (label: string) => settings.getByLabel(new RegExp(`^${label} for`))
    await expect(answer('Notifications')).toHaveValue('block')
    await expect(answer('Camera')).toHaveValue('ask')
    await answer('Camera').selectOption('allow')
    await expect(answer('Camera')).toHaveValue('allow')
    await shot(settings, 'site-permissions')
    await settings.getByText('All sites').click()
    await expect(answer('Camera')).toHaveValue('allow')
    await expect(answer('Microphone')).toHaveCount(0)
    await shot(settings, 'all-permissions')
    await answer('Camera').selectOption('ask')
    await expect(answer('Camera')).toHaveCount(0)

    // Deleting the site's data deletes its cookie; the reload then brings a new one.
    await tabs.first().click()
    const cookies = () =>
      app.evaluate(async ({ session }) =>
        (await session.defaultSession.cookies.get({})).map((c) => c.expirationDate),
      )
    const before = await cookies()
    await ui.waitForTimeout(1100)
    await expect(async () => {
      if (!(await ui.getByText('Cookies and site data').isVisible()))
        await ui.getByLabel('Site information').click()
      await ui.getByText('Cookies and site data').click({ timeout: 500 })
      await ui.getByText('Delete and reload').click({ timeout: 500 })
    }).toPass({ timeout: 10_000 })
    await expect.poll(async () => (await cookies())[0] ?? 0).toBeGreaterThan(before[0] ?? 0)

    // The tabs reach the window's top edge and each other, and a middle click there closes one.
    await ui.getByLabel('New tab').click()
    await expect(tabs).toHaveCount(3)
    await expect(ui.getByPlaceholder('Search or enter address')).toHaveValue('')
    await ui.waitForTimeout(400)
    await shot(ui, 'tabs')
    const boxes = await tabs.evaluateAll((all) =>
      all.map((t) => t.getBoundingClientRect().toJSON()),
    )
    expect(boxes[0].top).toBe(0)
    expect(boxes[1].left).toBeCloseTo(boxes[0].right, 1)
    const at = (x: number) =>
      ui.evaluate((v) => !!document.elementFromPoint(v, 0)?.closest('[role=tab]'), x)
    for (let x = boxes[0].left + 1; x < boxes[2].right; x += 7) expect(await at(x)).toBe(true)
    await ui.mouse.click(boxes[1].left + 60, 0, { button: 'middle' })
    await expect(tabs).toHaveCount(2)
  } finally {
    await quit(app)
    server.close()
    removeHome(home)
  }
})

test('a boogle that hung while quitting is ended, so pages keep their storage', async () => {
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end(
      '<title>-</title><script>try { localStorage.x = 1; document.title = "stored" } catch { document.title = "no storage" }</script>',
    )
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const old = await launch(home)
  // Playwright forgets the process once it has ended.
  const oldProcess = old.process()
  try {
    const oldUi = await chromeUi(old)
    await go(oldUi, site)
    await expect(oldUi.getByRole('tab').first()).toContainText('stored')
    // How a hung one looks: it lets others start, but still has the databases locked.
    await old.evaluate(({ app }) => app.releaseSingleInstanceLock())
    const app = await launch(home)
    try {
      // On Windows it is the shell around it that ends, with the exit code of boogle.
      if (onWindows) await expect.poll(() => oldProcess.exitCode).not.toBeNull()
      else expect(oldProcess.signalCode).toBe('SIGKILL')
      const ui = await chromeUi(app)
      await go(ui, site)
      await expect(ui.getByRole('tab').first()).toContainText('stored')
    } finally {
      await quit(app)
    }
  } finally {
    end(oldProcess)
    server.close()
    removeHome(home)
  }
})

test('Zen Mode puts the bars in a sidebar, on either side, also with compact mode @alone', async () => {
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end(`<title>page ${req.url}</title><p>some words</p>`)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  const app = await launch(home)
  const shot = async (page: Page, name: string) => {
    const dir = process.env.BOOGLE_SHOTS
    if (dir) await page.screenshot({ path: join(dir, `${name}.png`) })
  }
  try {
    const ui = await chromeUi(app)
    const tabs = ui.getByRole('tab')
    const card = () =>
      app.evaluate(({ BaseWindow }) => {
        const views = BaseWindow.getAllWindows()[0]?.contentView.children as
          | Electron.WebContentsView[]
          | undefined
        const isUi = (v: Electron.WebContentsView) =>
          v.webContents.getURL().includes('renderer/index.html')
        const { x, y, width } = views?.find((v) => !isUi(v))?.getBounds() ?? {}
        return { x, y, width }
      })
    const shortcut = (keyCode: string) =>
      app.evaluate(({ webContents }, key) => {
        const wc = webContents.getAllWebContents().find((w) => w.getURL().includes('renderer'))
        wc?.sendInputEvent({ type: 'keyDown', keyCode: key, modifiers: ['control', 'alt'] })
      }, keyCode)
    const W = await ui.evaluate(() => window.innerWidth)

    await go(ui, `${url}1`)
    for (const n of [2, 3, 4]) {
      await ui.getByLabel('New tab').click()
      await expect(tabs).toHaveCount(n)
      await go(ui, `${url}${n}`)
    }
    await expect(tabs.last()).toContainText('page /4')
    await tabs.first().click({ button: 'right' })
    await ui.getByRole('menuitem', { name: 'Pin tab' }).click()
    await expect(tabs).toHaveCount(3)

    await shortcut('Z')
    await expect.poll(card).toEqual({ x: 8, y: 8, width: W - 272 })
    await ui.waitForTimeout(300)
    await shot(ui, 'zen')
    // Rows, one below the other, that reach the edge of the window.
    const boxes = await tabs.evaluateAll((all) =>
      all.map((t) => t.getBoundingClientRect().toJSON()),
    )
    expect(boxes.map((b) => b.right)).toEqual([W, W, W])
    expect(boxes[1].top).toBe(boxes[0].bottom)
    // Every control is still there, inside the sidebar.
    for (const name of ['Back', 'Reload', 'Menu', 'Close window', 'Bookmark this page']) {
      const box = await ui.getByLabel(name, { exact: true }).boundingBox()
      expect(box?.x, name).toBeGreaterThanOrEqual(W - 256)
      expect((box?.x ?? 0) + (box?.width ?? 0), name).toBeLessThanOrEqual(W - 8)
    }
    await ui.mouse.click(W - 1, boxes[1].top + 18, { button: 'middle' })
    await expect(tabs).toHaveCount(2)

    // Popovers open inside the window.
    const inside = async (locator: ReturnType<Page['locator']>) => {
      const b = await locator.boundingBox()
      const h = await ui.evaluate(() => window.innerHeight)
      expect(b && b.x >= 0 && b.y >= 0 && b.x + b.width <= W && b.y + b.height <= h).toBe(true)
    }
    await expect(async () => {
      if (!(await ui.getByRole('menu').isVisible())) await ui.getByLabel('Menu').click()
      await inside(ui.getByRole('menu'))
    }).toPass({ timeout: 10_000 })
    await ui.waitForTimeout(250)
    await shot(ui, 'zen-menu')
    await ui.keyboard.press('Escape')
    await siteInfo(ui, 'Connection is not secure')
    await ui.waitForTimeout(300)
    await inside(ui.locator('.pop'))
    await shot(ui, 'zen-site')
    await ui.keyboard.press('Escape')

    // The new tab page and the window behind the sidebar show one scene.
    const sun = (page: Page) =>
      page
        .locator('circle[fill="url(#sun)"]')
        .evaluate((e) => {
          const { x, y, width } = e.getBoundingClientRect()
          return [x, y, width].map(Math.round)
        })
        .catch(() => [])
    const oneScene = async (name: string) => {
      const newtab = await pageAt(app, 'boogle://newtab')
      await expect
        .poll(async () => {
          const { x = 0, y = 0 } = await card()
          const [left = 0, top = 0, size = 0] = await sun(newtab)
          return [left + x, top + y, size]
        })
        .toEqual(await sun(ui))
      await ui.waitForTimeout(300)
      await shot(ui, name)
      await shot(newtab, `${name}-page`)
    }
    await ui.getByLabel('New tab').click()
    await oneScene('zen-newtab')

    // On the left, from the settings.
    await go(ui, 'boogle://settings/appearance')
    const settings = await pageAt(app, 'boogle://settings')
    await settings.locator('#zenSide select').selectOption('left')
    await expect.poll(card).toEqual({ x: 264, y: 8, width: W - 272 })
    await ui.waitForTimeout(300)
    await shot(ui, 'zen-left')
    await ui.getByLabel('New tab').click()
    await oneScene('zen-left-newtab')
    await tabs.nth(-2).click()

    // With compact mode the sidebar waits at its edge.
    const shown = () => ui.locator('.bars').evaluate((e) => getComputedStyle(e).opacity === '1')
    await shortcut('C')
    await expect.poll(card).toEqual({ x: 8, y: 8, width: W - 16 })
    await ui.mouse.move(600, 300)
    await expect.poll(shown).toBe(false)
    await ui.mouse.move(2, 300)
    await expect.poll(shown).toBe(true)
    await shortcut('C')

    await shortcut('Z')
    await expect.poll(card).toEqual({ x: 8, y: 106, width: W - 16 })
  } finally {
    await quit(app)
    server.close()
    removeHome(home)
  }
})

/** Pages with a title, for tests about tabs. */
async function pages(): Promise<{ url: string; close(): void }> {
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end(
      `<title>page ${req.url}</title><p>some words</p><a href="/linked">link</a><input><button onclick="document.body.requestFullscreen()">fill</button>`,
    )
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  return { url, close: () => server.close() }
}

async function shoot(page: Page, name: string): Promise<void> {
  const dir = process.env.BOOGLE_SHOTS
  if (dir) await page.screenshot({ path: join(dir, `${name}.png`) })
}

/** The pages on screen in the first window, from left to right. */
const onScreen = (app: ElectronApplication) =>
  app.evaluate(({ BaseWindow }) => {
    const views = (BaseWindow.getAllWindows()[0]?.contentView.children ??
      []) as Electron.WebContentsView[]
    return views
      .filter((v) => !v.webContents.getURL().includes('renderer/index.html') && v.getVisible())
      .map((v) => ({ path: v.webContents.getURL().replace(/^.*\//, ''), ...v.getBounds() }))
      .sort((a, b) => a.x - b.x)
  })

const press = (app: ElectronApplication, keyCode: string) =>
  app.evaluate(({ webContents }, key) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL().includes('renderer'))
    wc?.sendInputEvent({ type: 'keyDown', keyCode: key, modifiers: ['control', 'alt'] })
  }, keyCode)

test('split view shows two tabs side by side @alone', async () => {
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const site = await pages()
  const app = await launch(home)
  try {
    const ui = await chromeUi(app)
    const tabs = ui.getByRole('tab')
    const paths = async () => (await onScreen(app)).map((p) => p.path)
    const choose = (tab: number, name: string) =>
      expect(async () => {
        if (!(await ui.getByRole('menu').isVisible()))
          await tabs.nth(tab).click({ button: 'right' })
        await ui.getByRole('menuitem', { name }).click({ timeout: 500 })
      }).toPass({ timeout: 10_000 })
    await go(ui, `${site.url}1`)
    for (const n of [2, 3]) {
      await ui.getByLabel('New tab').click()
      await expect(tabs).toHaveCount(n)
      await go(ui, `${site.url}${n}`)
    }
    await expect(tabs.last()).toContainText('page /3')
    const whole = (await onScreen(app))[0]

    await choose(0, 'Open in split view')
    await expect.poll(paths).toEqual(['3', '1'])
    const [left, right] = await onScreen(app)
    expect(right.x - (left.x + left.width)).toBe(8)
    expect(left.x).toBe(whole.x)
    expect(left.width + right.width + 8).toBe(whole.width)
    await expect(tabs.first()).toHaveAttribute('aria-selected', 'true')
    await ui.waitForTimeout(300)
    await shoot(ui, 'split')

    // Clicking in the other page makes it the active one, and the address bar follows.
    await (await pageAt(app, `${site.url}3`)).locator('input').click()
    await expect(tabs.last()).toHaveAttribute('aria-selected', 'true')
    await expect(ui.locator('.display')).toContainText('/3')
    await expect.poll(paths).toEqual(['3', '1'])

    // Dragging the gap resizes both.
    const gap = await ui.locator('.gap[title]').boundingBox()
    if (!gap) throw new Error('no gap')
    await ui.mouse.move(gap.x + 4, gap.y + 200)
    await ui.mouse.down()
    await ui.mouse.move(gap.x - 196, gap.y + 200, { steps: 4 })
    await ui.mouse.up()
    await expect.poll(async () => (await onScreen(app))[0].width).toBeLessThan(left.width - 180)
    await choose(2, 'Swap sides')
    await expect.poll(paths).toEqual(['1', '3'])

    // Another tab shows alone, and going back brings both.
    await tabs.nth(1).click()
    await expect.poll(paths).toEqual(['2'])
    await tabs.nth(0).click()
    await expect.poll(paths).toEqual(['1', '3'])

    // Something that fills the screen does so alone.
    const first = await pageAt(app, `${site.url}1`)
    await first.getByRole('button', { name: 'fill' }).click()
    await ui.getByRole('alertdialog').getByRole('button', { name: 'Allow' }).click()
    await expect.poll(paths).toEqual(['1'])
    await expect.poll(() => first.evaluate(() => !!document.fullscreenElement)).toBe(true)
    await first.evaluate(() => document.exitFullscreen())
    await expect.poll(paths).toEqual(['1', '3'])

    // Closing one leaves the other.
    await tabs.first().click({ button: 'middle' })
    await expect.poll(paths).toEqual(['3'])
    await press(app, 'S')
    await expect(tabs).toHaveCount(3)
    await expect.poll(async () => (await onScreen(app)).length).toBe(2)
    await press(app, 'S')
    await expect.poll(async () => (await onScreen(app)).length).toBe(1)
    await expect(ui.locator('.gap[title]')).toHaveCount(0)
  } finally {
    await quit(app)
    site.close()
    removeHome(home)
  }
})

test('split view is back after a restart @relaunch', async () => {
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const site = await pages()
  let app = await launch(home)
  try {
    const ui = await chromeUi(app)
    const paths = async () => (await onScreen(app)).map((p) => p.path)
    await go(ui, `${site.url}1`)
    await expect(ui.getByRole('tab').first()).toContainText('page /1')
    await press(app, 'S')
    await expect(ui.getByRole('tab')).toHaveCount(2)
    await go(ui, `${site.url}2`)
    await expect.poll(paths).toEqual(['1', '2'])
    await quit(app)
    app = await launch(home)
    await expect.poll(paths).toEqual(['1', '2'])
  } finally {
    await quit(app)
    site.close()
    removeHome(home)
  }
})

test('text dragged from a page to the bars is searched for, in this tab or a new one', async () => {
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end(`<title>${req.url?.slice(1)}</title>`)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  const app = await launch(home)
  try {
    const ui = await chromeUi(app)
    // Searches must not reach the real search engine.
    await app.evaluate(({ session }) => {
      session.defaultSession.protocol.handle(
        'https',
        (r) =>
          new Response(`<title>${new URL(r.url).searchParams.get('q')}</title>`, {
            headers: { 'content-type': 'text/html' },
          }),
      )
    })
    await go(ui, `${site}page`)
    await expect(ui.locator('.tab .title')).toHaveText('page')
    /** What the bars get when something from a page is over them, and then dropped. */
    const drag = (selector: string, data: Record<string, string>, type: 'dragover' | 'drop') =>
      ui.evaluate(
        ([selector, data, type]) => {
          const dataTransfer = new DataTransfer()
          for (const [k, v] of Object.entries(data)) dataTransfer.setData(k, v)
          const e = new DragEvent(type, {
            dataTransfer,
            bubbles: true,
            cancelable: true,
            clientX: 600,
            clientY: 20,
          })
          document.querySelector(selector)?.dispatchEvent(e)
          return e.defaultPrevented
        },
        [selector, data, type] as const,
      )
    const titles = () => ui.locator('.tab .title').allTextContents()
    const text = { 'text/plain': 'frosted\n glass' }
    expect(await drag('.strip', text, 'dragover')).toBe(true)
    await expect(ui.locator('.omnibox')).toContainText('Drop to search in a new tab')
    if (process.env.BOOGLE_SHOTS)
      await ui.screenshot({ path: join(process.env.BOOGLE_SHOTS, 'drop-new.png') })
    await drag('.strip', text, 'drop')
    await expect.poll(titles).toEqual(['page', 'frosted glass'])
    await expect(ui.locator('.omnibox')).not.toContainText('Drop to search')

    await drag('.omnibox .display', { 'text/plain': 'second' }, 'dragover')
    await expect(ui.locator('.omnibox')).toContainText('Drop to search here')
    await drag('.omnibox .display', { 'text/plain': 'second' }, 'drop')
    await expect.poll(titles).toEqual(['page', 'second'])
    // A link opens, whatever its text.
    await drag('.tab', { 'text/plain': 'a link', 'text/uri-list': `${site}linked` }, 'drop')
    await expect.poll(titles).toEqual(['page', 'second', 'linked'])
    // Files are not for the bars, and boogle's own pages can't be opened like this.
    expect(await drag('.strip', { 'application/x-thing': 'x' }, 'dragover')).toBe(false)
    await drag('.strip', { 'text/plain': 'boogle://settings' }, 'drop')
    await expect.poll(titles).toEqual(['page', 'second', 'linked', 'boogle://settings'])
    await expect(ui.locator('.omnibox')).toContainText('duckduckgo.com')

    // In Zen Mode the whole sidebar takes it, the launcher too, and compact bars come out for it.
    await ui.getByLabel('Menu', { exact: true }).click()
    await ui.getByRole('menuitemcheckbox', { name: 'Zen Mode' }).click()
    await expect(ui.locator('.strip.vertical')).toHaveCount(1)
    await drag('.launcher', { 'text/plain': 'zen' }, 'drop')
    await expect(ui.locator('.tab')).toHaveCount(5)
    await expect(ui.locator('.tab.active .title')).toHaveText('zen')
    await ui.getByLabel('Menu', { exact: true }).click()
    await ui.getByRole('menuitemcheckbox', { name: 'Compact mode' }).click()
    await ui.mouse.move(400, 300)
    await expect(ui.locator('.frame.peek')).toHaveCount(0)
    await ui.evaluate(() => {
      const dataTransfer = new DataTransfer()
      dataTransfer.setData('text/plain', 'x')
      const clientX = window.innerWidth - 3
      document.querySelector('.frame')?.dispatchEvent(
        new DragEvent('dragover', {
          dataTransfer,
          bubbles: true,
          cancelable: true,
          clientX,
          clientY: 300,
        }),
      )
    })
    await expect(ui.locator('.frame.peek')).toHaveCount(1)
  } finally {
    await quit(app)
    server.close()
    removeHome(home)
  }
})

test('presets keep tabs in order with their groups, take dragged tabs, and open again @relaunch', async () => {
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end(`<title>${req.url?.slice(1)}</title>`)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  let app = await launch(home)
  try {
    let ui = await chromeUi(app)
    const shot = async (name: string) => {
      const dir = process.env.BOOGLE_SHOTS
      if (!dir) return
      await ui.waitForTimeout(400)
      await ui.screenshot({ path: join(dir, `${name}.png`) })
    }
    const names = ['Quercus', 'Notes', 'Essay', 'Video']
    for (const [i, n] of names.entries()) {
      if (i) await ui.getByLabel('New tab', { exact: true }).click()
      await go(ui, site + n)
      await expect(ui.getByRole('tab').nth(i).locator('.title')).toHaveText(n)
    }
    const tab = (n: string) => ui.locator('.tab', { has: ui.getByText(n, { exact: true }) })
    // Notes and Essay are a group called Writing.
    await tab('Notes').click({ button: 'right' })
    await ui.getByRole('menuitem', { name: 'New group' }).click()
    await ui.getByLabel('Group name').fill('Writing')
    await ui.keyboard.press('Enter')
    await tab('Essay').click({ button: 'right' })
    await ui.getByRole('menuitem', { name: 'Move to Writing' }).click()

    const find = () => ({
      panel: ui.getByRole('dialog', { name: 'Presets' }),
      button: ui.getByRole('button', { name: 'Presets', exact: true }),
    })
    let { panel, button } = find()
    /** "Quercus #Writing *Notes *Essay" */
    const rows = () =>
      panel.locator('.row').evaluateAll((all) =>
        all
          .map((r) => {
            const input = r.querySelector('input')
            return input
              ? `${r.classList.contains('grouped') ? '*' : ''}${input.value}`
              : `#${r.textContent?.trim()}`
          })
          .join(' '),
      )
    const middle = async (l: Locator) => {
      const b = await l.boundingBox()
      if (!b) throw new Error('not on screen')
      return { x: b.x + b.width / 2, y: b.y + b.height / 2 }
    }
    const drag = async (from: Locator, to: { x: number; y: number }, drop = true) => {
      const at = await middle(from)
      await ui.mouse.move(at.x, at.y)
      await ui.mouse.down()
      await ui.mouse.move(at.x, at.y + 8)
      await ui.mouse.move(to.x, to.y, { steps: 8 })
      if (drop) await ui.mouse.up()
    }

    // Saving the open tabs keeps their order and groups.
    await button.click()
    await shot('presets-none')
    await panel.getByRole('button', { name: 'Save open tabs' }).click()
    await expect(panel.getByLabel('Preset name')).toBeFocused()
    await ui.keyboard.type('School')
    await expect.poll(rows).toBe('Quercus #Writing *Notes *Essay Video')

    // A tab dragged in lands where it is dropped, under a name of its own, and stays in the window.
    const label = await middle(panel.locator('.row').nth(1))
    await drag(tab('Quercus'), { x: label.x, y: label.y - 12 }, false)
    await shot('presets-drag')
    await ui.mouse.up()
    await expect(panel).toBeVisible()
    await expect.poll(rows).toBe('Quercus Quercus #Writing *Notes *Essay Video')
    await panel.getByLabel('Tab name').nth(1).fill('Syllabus')
    await expect(ui.locator('.tab')).toHaveCount(4)
    await expect(tab('Video')).toHaveClass(/active/)

    // Rows move by their icon, and a group as a whole by its label.
    const row = (i: number) => panel.locator('.row').nth(i)
    await drag(row(5).locator('.grip'), { x: 300, y: (await middle(row(0))).y - 20 })
    await expect.poll(rows).toBe('Video Quercus Syllabus #Writing *Notes *Essay')
    await drag(row(3).locator('.chip'), { x: 300, y: (await middle(row(0))).y - 20 })
    await expect.poll(rows).toBe('#Writing *Notes *Essay Video Quercus Syllabus')
    await panel.getByLabel('Remove from preset').nth(2).click()
    await expect.poll(rows).toBe('#Writing *Notes *Essay Quercus Syllabus')
    await panel.getByLabel('Add an address').fill(`${site}Doc`)
    await ui.keyboard.press('Enter')
    await expect(panel.locator('.row')).toHaveCount(6)
    await panel.getByLabel('Tab name').last().fill('Doc')
    await shot('presets-edit')

    // On the grid, a group dropped on "New preset" makes one with its name.
    await panel.getByLabel('All presets').click()
    await drag(ui.locator('.strip .group'), await middle(panel.locator('.card').last()))
    await expect(panel.locator('.card')).toHaveCount(3)
    await expect(panel.locator('.card').nth(1)).toContainText('2 tabs')
    await drag(tab('Video'), await middle(panel.locator('.card').nth(1)))
    await expect(panel.locator('.card').nth(1)).toContainText('3 tabs')
    await shot('presets-grid')
    // A click on a tab goes to it, and Escape closes too.
    await tab('Quercus').click()
    await expect(panel).toHaveCount(0)
    await expect(tab('Quercus')).toHaveClass(/active/)
    await button.click()
    await ui.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)

    // After a restart it opens as it was saved, and only the first tab loads.
    await quit(app)
    app = await launch(home)
    ui = await chromeUi(app)
    ;({ panel, button } = find())
    await expect(ui.locator('.tab')).toHaveCount(4)
    await ui.getByLabel('New tab', { exact: true }).click()
    await expect(ui.locator('.tab')).toHaveCount(5)
    await ui.getByLabel('Menu', { exact: true }).click()
    await ui.getByRole('menuitem', { name: 'Presets' }).click()
    await ui.getByRole('button', { name: 'Open School' }).click()
    // It gets a window of its own; this one stays as it was.
    const bars = () => app.windows().filter((w) => w.url().includes('renderer/index.html'))
    await expect.poll(() => bars().length).toBe(2)
    const own = bars().find((w) => w !== ui) as Page
    await expect(own.locator('.tab')).toHaveCount(5)
    await expect(ui.locator('.tab')).toHaveCount(5)
    const strip = (of: Page) => () =>
      of.evaluate(() =>
        [...document.querySelectorAll('.strip .tab, .strip .group')]
          .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)
          .map((e) =>
            e.classList.contains('group')
              ? `#${e.textContent?.trim()}`
              : `${e.classList.contains('grouped') ? '*' : ''}${e.querySelector('.title')?.textContent}`,
          )
          .join(' '),
      )
    const school = '#Writing *Notes *Essay Quercus Syllabus Doc'
    await expect.poll(strip(own)).toBe(school)
    await expect(own.locator('.tab').first()).toHaveClass(/active/)
    await expect(own.locator('.tab.asleep').filter({ hasText: 'Syllabus' })).toHaveCount(1)
    // A window with nothing but new tabs is used itself, and they make way.
    await ui.getByLabel('Menu', { exact: true }).click()
    await ui.getByRole('menuitem', { name: 'New window' }).click()
    await expect.poll(() => bars().length).toBe(3)
    const empty = bars().find((w) => w !== ui && w !== own) as Page
    await empty.getByLabel('New tab', { exact: true }).click()
    await expect(empty.locator('.tab')).toHaveCount(2)
    await empty.getByRole('button', { name: 'Presets', exact: true }).click()
    await empty.getByRole('button', { name: 'Open School' }).click()
    await expect.poll(strip(empty)).toBe(school)
    expect(bars()).toHaveLength(3)

    // Deleting asks once more.
    await button.click()
    await panel.getByLabel('Edit School').click()
    await panel.getByRole('button', { name: 'Delete' }).click()
    await panel.getByRole('button', { name: 'Really delete it?' }).click()
    await expect(panel.locator('.card')).toHaveCount(2)
    // Also in Zen Mode, beside the sidebar.
    await ui.keyboard.press('Escape')
    await ui.getByLabel('Menu', { exact: true }).click()
    await ui.getByRole('menuitemcheckbox', { name: 'Zen Mode' }).click()
    await button.click()
    await drag(tab('Video'), await middle(panel.locator('.card').first()))
    await expect(panel.locator('.card').first()).toContainText('4 tabs')
    await shot('presets-zen')
  } finally {
    await quit(app)
    server.close()
    removeHome(home)
  }
})

test('tabs and groups slide along the row, and tabs join the group they touch', async () => {
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end(`<title>${req.url?.slice(1)}</title>`)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  const app = await launch(home)
  const shot = async (ui: Page, name: string) => {
    const dir = process.env.BOOGLE_SHOTS
    if (dir) await ui.screenshot({ path: join(dir, `${name}.png`) })
  }
  try {
    const ui = await chromeUi(app)
    const tabs = ui.getByRole('tab')
    const names = ['A', 'B', 'C', 'D', 'E']
    for (const [i, n] of names.entries()) {
      if (i) await ui.getByLabel('New tab', { exact: true }).click()
      await expect(tabs).toHaveCount(i + 1)
      await go(ui, site + n)
      await expect(tabs.nth(i).locator('.title')).toHaveText(n)
    }
    const tab = (n: string) => ui.locator('.tab', { has: ui.getByText(n, { exact: true }) })
    /** The row as it looks: "A [ B C ] D". */
    const row = () =>
      ui.evaluate(() => {
        const vertical = !!document.querySelector('.strip.vertical')
        const at = (e: Element) => e.getBoundingClientRect()[vertical ? 'top' : 'left']
        return [...document.querySelectorAll('.strip .tab, .strip .group')]
          .sort((a, b) => at(a) - at(b))
          .map((e) =>
            e.classList.contains('group')
              ? '#'
              : `${e.querySelector('.title')?.textContent}${e.classList.contains('grouped') ? '*' : ''}`,
          )
          .join(' ')
      })
    const centre = async (l: Locator) => {
      const b = await l.boundingBox()
      if (!b) throw new Error('not on screen')
      return { x: b.x + b.width / 2, y: b.y + b.height / 2, width: b.width }
    }
    const drag = async (l: Locator, dx: number, dy = 0, drop = true) => {
      const { x, y } = await centre(l)
      await ui.mouse.move(x, y)
      await ui.mouse.down()
      await ui.mouse.move(x + dx, y + dy, { steps: 8 })
      if (drop) await ui.mouse.up()
    }
    await expect.poll(row).toBe('A B C D E')
    const { width } = await centre(tab('A'))

    // Only the tab itself moves, and only along the row, while the others make way.
    const before = await tab('A').boundingBox()
    await drag(tab('A'), width * 1.2, 200, false)
    await ui.waitForTimeout(250)
    const during = await tab('A').boundingBox()
    expect(during?.y).toBe(before?.y)
    expect(Math.round((during?.x ?? 0) - (before?.x ?? 0))).toBe(Math.round(width * 1.2))
    const made = (await tab('B').boundingBox())?.x ?? 0
    expect(Math.abs(made - (before?.x ?? 0))).toBeLessThan(2)
    await shot(ui, 'drag-tab')
    // Escape puts it back.
    await ui.keyboard.press('Escape')
    await ui.mouse.up()
    await ui.waitForTimeout(250)
    expect(await row()).toBe('A B C D E')
    await drag(tab('A'), width * 1.2)
    await expect.poll(row).toBe('B A C D E')
    await drag(tab('A'), -width)
    await expect.poll(row).toBe('A B C D E')

    // A group of C, which D joins by touching it.
    await tab('C').click({ button: 'right' })
    await ui.getByRole('menuitem', { name: 'New group' }).click()
    await ui.keyboard.press('Escape')
    await expect.poll(row).toBe('A B # C* D E')
    await ui.waitForTimeout(250)
    await drag(tab('D'), -20, 0, false)
    await expect(tab('D')).toHaveClass(/grouped/)
    await shot(ui, 'drag-join')
    await ui.mouse.up()
    await expect.poll(row).toBe('A B # C* D* E')
    await ui.waitForTimeout(250)
    await drag(tab('B'), 30)
    await expect.poll(row).toBe('A # B* C* D* E')
    // And leaves by being dragged off.
    await ui.waitForTimeout(250)
    await drag(tab('D'), 60)
    await expect.poll(row).toBe('A # B* C* D E')

    // The label takes the whole group along, and a drag isn't a click: it stays open.
    const label = ui.locator('.group')
    await ui.waitForTimeout(250)
    await drag(label, -width * 0.8, 0, false)
    await ui.waitForTimeout(250)
    await shot(ui, 'drag-group')
    await ui.mouse.up()
    await expect.poll(row).toBe('# B* C* A D E')
    await expect(label).toHaveAttribute('aria-expanded', 'true')
    await ui.waitForTimeout(250)
    await label.click()
    await expect(label).toHaveAttribute('aria-expanded', 'false')
    // C is on screen or not, but folded or not, a group can be moved and joined.
    await tab('E').click()
    await expect.poll(row).toBe('# A D E')
    await ui.waitForTimeout(250)
    await drag(label, 2000)
    await expect.poll(row).toBe('A D E #')
    await ui.waitForTimeout(250)
    await drag(tab('E'), 20)
    await expect(label).toContainText('3')

    // The same in the sidebar, where a tab can also be dropped on the launcher.
    await label.click()
    await ui.getByLabel('Menu', { exact: true }).click()
    await ui.getByRole('menuitemcheckbox', { name: 'Zen Mode' }).click()
    await expect.poll(row).toMatch(/^A D # /)
    await ui.waitForTimeout(250)
    await drag(tab('D'), 300, -40)
    await expect.poll(row).toMatch(/^D A # /)
    await ui.waitForTimeout(250)
    const from = await centre(tab('D'))
    const to = await centre(ui.locator('.launcher'))
    await drag(tab('D'), to.x - from.x, to.y - from.y, false)
    await shot(ui, 'drag-launcher')
    await ui.mouse.up()
    await expect(ui.locator('.launcher .site')).toHaveCount(1)
    expect(await row()).toMatch(/^D A # /)
  } finally {
    await quit(app)
    server.close()
    removeHome(home)
  }
})

test('tabs can be put in coloured groups that fold and are saved @alone', async () => {
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const site = await pages()
  const app = await launch(home)
  try {
    const ui = await chromeUi(app)
    const tabs = ui.getByRole('tab')
    const names = () =>
      tabs.evaluateAll((all) =>
        all
          .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)
          .map((t) => t.querySelector('.title')?.textContent?.replace('page /', '')),
      )
    const tab = (n: number) => tabs.filter({ hasText: `page /${n}` })
    const choose = (n: number, name: string) =>
      expect(async () => {
        if (!(await ui.getByRole('menu').isVisible())) await tab(n).click({ button: 'right' })
        await ui.getByRole('menuitem', { name }).click({ timeout: 500 })
      }).toPass({ timeout: 10_000 })
    await go(ui, `${site.url}1`)
    for (const n of [2, 3, 4]) {
      await ui.getByLabel('New tab').click()
      await expect(tabs).toHaveCount(n)
      await go(ui, `${site.url}${n}`)
    }
    await expect(tab(4)).toBeVisible()

    await choose(1, 'New group')
    const name = ui.getByLabel('Group name')
    await expect(name).toBeFocused()
    await name.fill('Media')
    await ui.getByRole('radio', { name: 'green' }).click()
    await expect(ui.getByRole('radio', { name: 'green' })).toHaveAttribute('aria-checked', 'true')
    await shoot(ui, 'group-edit')
    await name.press('Enter')
    const group = ui.getByRole('button', { name: 'Tab group Media' })
    await expect(group).toBeVisible()

    // A tab that joins moves next to the others in it.
    await choose(3, 'Move to Media')
    await expect.poll(names).toEqual(['1', '3', '2', '4'])
    const box = async (l: ReturnType<Page['locator']>) => (await l.boundingBox())?.x ?? 0
    expect(await box(group)).toBeLessThan(await box(tab(1)))
    await ui.waitForTimeout(300)
    await shoot(ui, 'groups')
    await press(app, 'Z')
    await ui.waitForTimeout(400)
    await shoot(ui, 'groups-zen')
    await press(app, 'Z')

    await group.click()
    await expect.poll(names).toEqual(['2', '4'])
    await expect(group).toContainText('2')
    await group.click()
    await expect.poll(names).toEqual(['1', '3', '2', '4'])

    // Saved with the session.
    await expect
      .poll(() => {
        const db = new DatabaseSync(join(home, '.config', 'boogle', 'boogle.sqlite'))
        const row = db.prepare('SELECT value FROM session').get() as { value: string }
        db.close()
        const [w] = JSON.parse(row.value)
        return [
          w.groups.map((g: { name: string; colour: string }) => [g.name, g.colour]),
          w.tabs.map((t: { group: number | null }) => t.group),
        ]
      })
      .toEqual([[['Media', 'green']], [1, 1, null, null]])

    await choose(3, 'Remove from group')
    await expect.poll(names).toEqual(['1', '3', '2', '4'])
    await expect(async () => {
      if (!(await name.isVisible())) await group.click({ button: 'right' })
      await ui.getByRole('button', { name: 'Close group and its tabs' }).click({ timeout: 500 })
    }).toPass({ timeout: 10_000 })
    await expect.poll(names).toEqual(['3', '2', '4'])
    await expect(group).toHaveCount(0)
  } finally {
    await quit(app)
    site.close()
    removeHome(home)
  }
})

test('a picture of an element can be copied or saved, also what is out of view @alone', async () => {
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end(`<title>Shapes / one</title><body style="margin:0">
      <div id="small" style="width:200px;height:100px;background:rgb(0,128,0)" onclick="document.title='clicked'"></div>
      <div id="tall" style="width:300px;height:3000px;background:linear-gradient(rgb(255,0,0) 50%,rgb(0,0,255) 50%)"></div>`)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  const app = await launch(home)
  try {
    const ui = await chromeUi(app)
    await go(ui, url)
    const page = await pageAt(app, url)
    await expect(ui.getByRole('tab').first()).toContainText('Shapes')
    const file = join(home, 'shot.png')
    await app.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async (...args: unknown[]) => {
        Object.assign(globalThis, { suggested: (args[1] as { defaultPath: string }).defaultPath })
        return { canceled: false, filePath }
      }
    }, file)
    /** Size, and the colours near the top and the bottom. */
    const picture = () =>
      app.evaluate(({ nativeImage }, path) => {
        const image = nativeImage.createFromPath(path)
        const { width, height } = image.getSize()
        const bits = image.toBitmap()
        const colour = (y: number) => {
          const i = (y * width + 20) * 4
          return [bits[i + 2], bits[i + 1], bits[i]]
        }
        return { width, height, top: colour(5), bottom: colour(height - 5) }
      }, file)
    const start = async () => {
      // The note that a picture was copied has to be gone, or it looks like the picker.
      await expect.poll(() => page.evaluate(() => document.documentElement.children.length)).toBe(2)
      await app.evaluate(({ webContents }) => {
        const wc = webContents.getAllWebContents().find((w) => w.getURL().includes('renderer'))
        wc?.sendInputEvent({ type: 'keyDown', keyCode: 'S', modifiers: ['control', 'shift'] })
      })
      await expect.poll(() => page.evaluate(() => document.documentElement.children.length)).toBe(3)
    }
    const density = await page.evaluate(() => devicePixelRatio)

    await start()
    await page.mouse.move(100, 50)
    await page.mouse.click(100, 50)
    await page.waitForTimeout(150)
    await shoot(page, 'picker')
    // Its buttons are under the element: copy, save, cancel.
    await page.mouse.click(95, 130)
    await expect.poll(() => existsSync(file)).toBe(true)
    await expect.poll(picture).toEqual({
      width: 200 * density,
      height: 100 * density,
      top: [0, 128, 0],
      bottom: [0, 128, 0],
    })
    expect(await app.evaluate(() => (globalThis as { suggested?: string }).suggested)).toMatch(
      /[\\/]Shapes one\.png$/,
    )
    // The page never saw the click, and nothing of the picker is left in it.
    expect(await page.title()).toBe('Shapes / one')
    expect(await page.evaluate(() => document.documentElement.children.length)).toBe(2)

    // Taller than the window, zoomed and scrolled: all of it, at the right place.
    rmSync(file)
    await app.evaluate(({ webContents }, u) => {
      webContents
        .getAllWebContents()
        .find((w) => w.getURL() === u)
        ?.setZoomFactor(1.5)
    }, url)
    await page.evaluate(() => scrollTo(0, 700))
    await start()
    await page.mouse.click(100, 200)
    await page.waitForTimeout(150)
    await shoot(page, 'picker-tall')
    await page.keyboard.press('Enter')
    await expect
      .poll(() => app.evaluate(async ({ clipboard }) => clipboard.has('image/png')))
      .toBe(true)
    await start()
    await page.mouse.click(100, 200)
    await page.waitForTimeout(150)
    const zoomed = await page.evaluate(() => devicePixelRatio)
    // "Save…" by position: the bar is at the top, as the element starts above the window.
    await page.mouse.click(109, 26)
    await expect.poll(() => existsSync(file)).toBe(true)
    await expect.poll(picture).toEqual({
      width: 300 * zoomed,
      height: 3000 * zoomed,
      top: [255, 0, 0],
      bottom: [0, 0, 255],
    })

    // Escape leaves without a picture.
    await start()
    await page.keyboard.press('Escape')
    await expect.poll(() => page.evaluate(() => document.documentElement.children.length)).toBe(2)
  } finally {
    await quit(app)
    server.close()
    removeHome(home)
  }
})

test('CSS of your own changes a site while you type, and stays @alone', async () => {
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const site = await pages()
  const app = await launch(home)
  try {
    const ui = await chromeUi(app)
    await go(ui, `${site.url}1`)
    const page = await pageAt(app, site.url)
    const colour = () =>
      page.evaluate(() => getComputedStyle(document.querySelector('p') as Element).color)
    const area = ui.getByLabel('CSS for this site')
    const edit = () =>
      expect(async () => {
        if (!(await area.isVisible())) {
          await siteInfo(ui, 'Your own CSS')
          await ui.getByRole('button', { name: 'Your own CSS' }).click({ timeout: 3000 })
        }
        await expect(area).toBeVisible({ timeout: 500 })
      }).toPass({ timeout: 10_000 })
    await edit()
    await area.fill('p { color: rgb(1, 2, 3) }')
    await expect.poll(colour).toBe('rgb(1, 2, 3)')
    await ui.waitForTimeout(300)
    await shoot(ui, 'site-css')
    // What was typed before is gone, not underneath.
    await area.fill('p { background: red }')
    await expect.poll(colour).toBe('rgb(0, 0, 0)')
    await area.fill('p { color: rgb(4, 5, 6) }')
    await expect.poll(colour).toBe('rgb(4, 5, 6)')
    await ui.keyboard.press('Escape')

    await go(ui, `${site.url}2`)
    await expect(ui.getByRole('tab').first()).toContainText('page /2')
    await expect.poll(colour).toBe('rgb(4, 5, 6)')
    await edit()
    await expect(area).toHaveValue('p { color: rgb(4, 5, 6) }')
    await area.fill('')
    await expect.poll(colour).toBe('rgb(0, 0, 0)')
  } finally {
    await quit(app)
    site.close()
    removeHome(home)
  }
})

test('burning closes every tab and erases where you have been, but not bookmarks', async () => {
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'seen=1; Max-Age=9999' })
    res.end(
      '<title>secret place</title><script>document.title += localStorage.been ? " again" : " new"; localStorage.been = 1</script>',
    )
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  const app = await launch(home)
  try {
    const ui = await chromeUi(app)
    const file = join(home, '.config', 'boogle', 'boogle.sqlite')
    const count = (table: string) => {
      const db = new DatabaseSync(file)
      const row = db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }
      db.close()
      return row.n
    }
    const cookies = () =>
      app.evaluate(async ({ session }) => (await session.defaultSession.cookies.get({})).length)
    const burn = () =>
      app.evaluate(({ webContents }) => {
        const wc = webContents.getAllWebContents().find((w) => w.getURL().includes('renderer'))
        wc?.sendInputEvent({ type: 'keyDown', keyCode: 'B', modifiers: ['control', 'alt'] })
      })
    await go(ui, `${url}private-matter`)
    await expect(ui.getByRole('tab').first()).toContainText('secret place')
    await expect.poll(cookies).toBe(1)
    await expect.poll(() => count('visits')).toBe(1)
    const db = new DatabaseSync(file)
    db.exec("INSERT INTO bookmarks (title, url) VALUES ('keep', 'https://keep.test/')")
    db.close()

    // Cancelling changes nothing, and neither does Escape.
    await burn()
    await ui.waitForTimeout(500)
    await shoot(ui, 'question-burn')
    await reply(ui, 'Burn everything?', 'Cancel')
    await burn()
    await expect(question(ui, 'Burn everything?')).toBeVisible()
    await ui.keyboard.press('Escape')
    await expect(question(ui, 'Burn everything?')).toHaveCount(0)
    await ui.waitForTimeout(300)
    expect(await cookies()).toBe(1)
    await expect(ui.getByRole('tab')).toHaveCount(1)

    await burn()
    await question(ui, 'Burn everything?').getByRole('button', { name: 'Burn' }).click()
    await expect.poll(cookies).toBe(0)
    await expect.poll(() => count('visits')).toBe(0)
    expect(count('bookmarks')).toBe(1)
    await expect
      .poll(() => app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length))
      .toBe(1)
    await expect.poll(() => app.windows().some((w) => w.url().startsWith(url))).toBe(false)
    // Not even in what the database file has left over.
    await expect
      .poll(() =>
        [file, `${file}-wal`]
          .filter((f) => existsSync(f))
          .some((f) => readFileSync(f).includes('private-matter')),
      )
      .toBe(false)
    // Its storage is empty too.
    const fresh = await chromeUi(app)
    await go(fresh, `${url}back`)
    await expect(fresh.getByRole('tab').first()).toContainText('secret place new')
  } finally {
    await quit(app)
    server.close()
    removeHome(home)
  }
})

/** Boogle's own dialog. */
const question = (ui: Page, title: string | RegExp) => ui.getByRole('alertdialog', { name: title })
async function reply(ui: Page, title: string | RegExp, button: string): Promise<void> {
  await question(ui, title).getByRole('button', { name: button, exact: true }).click()
  await expect(question(ui, title)).toHaveCount(0)
}

/** A server for one test, with a page per path. */
async function serve(paths: Record<string, string>): Promise<{ url: string; close(): void }> {
  const server = createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end(paths[req.url ?? ''] ?? `<title>page ${req.url}</title>`)
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  return { url, close: () => server.close() }
}

test('a page can sign in through a popup, which closes itself', async () => {
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const site = await serve({
    '/': `<title>shop</title><button onclick="window.open('/login', 'login', 'width=400,height=500')">popup</button>
      <button onclick="w = window.open('', 'blank', 'width=400,height=500'); w.location = '/login'">empty first</button>
      <a target="_blank" rel="noopener" href="/linked">link</a>
      <script>onmessage = (e) => { document.title = e.data }</script>`,
    '/login': `<title>login</title><button onclick="opener.postMessage('signed in', '*'); window.close()">ok</button>`,
  })
  const app = await launch(home)
  try {
    const ui = await chromeUi(app)
    const tabs = ui.getByRole('tab')
    await go(ui, site.url)
    const page = await pageAt(app, site.url)
    for (const way of ['popup', 'empty first']) {
      await page.evaluate(() => {
        document.title = 'shop'
      })
      await page.getByRole('button', { name: way }).click()
      await expect(tabs).toHaveCount(2)
      await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true')
      const login = await pageAt(app, `${site.url}login`)
      await expect(ui.locator('.display')).toContainText('/login')
      // As locked down as any other tab.
      const prefs = await app.evaluate(({ webContents }) => {
        const wc = webContents.getAllWebContents().find((w) => w.getURL().endsWith('/login'))
        const p = (
          wc as unknown as { getLastWebPreferences(): Electron.WebPreferences }
        ).getLastWebPreferences()
        return [p.sandbox, p.contextIsolation, p.nodeIntegration, p.preload ?? null]
      })
      expect(prefs).toEqual([true, true, false, null])
      // An unrelated tab next to it must not be where closing leads.
      // The click closes its own page, sometimes before Playwright is done with it. What follows shows it worked.
      await login
        .getByRole('button', { name: 'ok' })
        .click()
        .catch((e) => {
          if (!/has been closed/.test(String(e))) throw e
        })
      await expect(tabs).toHaveCount(1)
      await expect(tabs.first()).toContainText('signed in')
      await expect(tabs.first()).toHaveAttribute('aria-selected', 'true')
    }
    await page.getByRole('link').click()
    await expect(tabs.nth(1)).toContainText('page /linked')
    await tabs.nth(0).click()
    await page.getByRole('link').click({ modifiers: ['Control'] })
    await expect(tabs).toHaveCount(3)
    await expect(tabs.nth(1)).toContainText('page /linked')
    await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true')
  } finally {
    await quit(app)
    site.close()
    removeHome(home)
  }
})

test('leaving a page with unsaved changes asks first, and then goes where it was going', async () => {
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const posts: string[] = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (d) => {
      body += d
    })
    req.on('end', () => {
      if (req.method === 'POST') posts.push(`${req.url} ${body}`)
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end(
        req.url?.startsWith('/edit')
          ? `<title>editor</title><form method="post" action="/saved"><input name="text"><button>send</button></form>
             <a href="/next?a=1">next</a><script>onbeforeunload = (e) => e.preventDefault()</script>`
          : `<title>page ${req.url}</title>`,
      )
    })
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  const app = await launch(home)
  try {
    const ui = await chromeUi(app)
    const tabs = ui.getByRole('tab')
    const ASK = 'Leave this page?'
    const page = await (async () => {
      await go(ui, `${url}start`)
      await expect(tabs.first()).toContainText('page /start')
      return pageAt(app, url)
    })()
    const input = page.locator('input')
    /** Open the editor and change something. */
    const edit = async () => {
      await go(ui, `${url}edit`)
      await expect(tabs.first()).toContainText('editor')
      await input.click()
      await page.keyboard.type('words')
      await expect(input).toHaveValue('words')
    }
    /** Not through Playwright, which waits for a navigation that was called off. */
    const js = (code: string) =>
      app.evaluate(
        ({ webContents }, [u, c]) =>
          webContents
            .getAllWebContents()
            .find((w) => w.getURL().startsWith(u as string))
            ?.executeJavaScript(c as string),
        [url, code],
      )
    const click = (selector: string) =>
      js(`setTimeout(() => document.querySelector('${selector}').click()); 0`)
    const value = () => js(`document.querySelector('input')?.value`)
    const title = (text: string) => expect(tabs.first()).toContainText(text)

    await edit()
    await click('a')
    await expect(question(ui, ASK)).toBeVisible()
    await ui.waitForTimeout(500)
    await shoot(ui, 'question-leave')
    await reply(ui, ASK, 'Stay')
    await ui.waitForTimeout(300)
    expect(await value()).toBe('words')
    // A link, a form with what was typed, reload, back and the address bar.
    await click('a')
    await reply(ui, ASK, 'Leave')
    await title('page /next?a=1')

    await edit()
    await click('form button')
    await reply(ui, ASK, 'Leave')
    await title('page /saved')
    expect(posts).toEqual(['/saved text=words'])

    await edit()
    await ui.getByLabel('Reload').click()
    await reply(ui, ASK, 'Leave')
    await expect.poll(value).toBe('')

    await go(ui, `${url}start`)
    await title('page /start')
    await edit()
    await ui.getByLabel('Back', { exact: true }).click()
    await reply(ui, ASK, 'Leave')
    await title('page /start')

    await edit()
    await go(ui, `${url}typed`)
    await reply(ui, ASK, 'Leave')
    await title('page /typed')

    // Closing the tab asks as well, also when it isn't the one on screen.
    await edit()
    await ui.getByLabel('New tab').click()
    await expect(tabs).toHaveCount(2)
    await tabs.first().click({ button: 'middle' })
    await expect(question(ui, ASK)).toBeVisible()
    // Longer than a page that hangs would get.
    await page.waitForTimeout(1800)
    await reply(ui, ASK, 'Stay')
    await expect(tabs).toHaveCount(2)
    expect(await value()).toBe('words')
    await tabs.first().click({ button: 'middle' })
    await reply(ui, ASK, 'Leave')
    await expect(tabs).toHaveCount(1)

    // Without having used the page there is nothing to lose.
    await go(ui, `${url}edit`)
    await title('editor')
    await ui.getByLabel('New tab').click()
    await tabs.first().click({ button: 'middle' })
    await expect(tabs).toHaveCount(1)
    await expect(question(ui, ASK)).toHaveCount(0)
  } finally {
    await quit(app)
    server.close()
    removeHome(home)
  }
})

test('links for other programs open after a question', async () => {
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const site = await serve({
    '/': `<title>links</title><a id="zoom" href="zoommtg://join/2">call</a><a id="file" href="file:///etc/passwd">file</a>
      <a id="mail" href="mailto:a@b.test?subject=hi%20there">write</a>
      <button onclick="document.querySelector('iframe').src = 'zoommtg://join/1'">frame</button><iframe></iframe>`,
  })
  const app = await launch(home)
  try {
    const ui = await chromeUi(app)
    const tabs = ui.getByRole('tab')
    await go(ui, site.url)
    const page = await pageAt(app, site.url)
    const programs = (mail: string) =>
      app.evaluate(({ app, shell }, name) => {
        const g = globalThis as unknown as { opened: string[] }
        g.opened = []
        app.getApplicationNameForProtocol = (url) =>
          url.startsWith('mailto:') ? name : 'some-program.desktop'
        shell.openExternal = async (url: string) => {
          g.opened.push(url)
        }
      }, mail)
    const opened = () => app.evaluate(() => (globalThis as unknown as { opened: string[] }).opened)
    /** From a script, which isn't the user using the page. */
    const click = (selector: string) =>
      page.evaluate(
        (s) => setTimeout(() => document.querySelector<HTMLElement>(s)?.click()),
        selector,
      )
    const touch = () => page.mouse.click(5, 250)
    const OPEN = 'Open some-program?'
    await programs('org.mozilla.firefox.desktop')
    await click('#zoom')
    await reply(ui, OPEN, 'Cancel')
    await click('#zoom')
    await page.waitForTimeout(400)
    await expect(question(ui, OPEN), 'does not nag after a no').toHaveCount(0)

    await touch()
    await click('#zoom')
    await reply(ui, OPEN, 'Open')
    await expect.poll(opened).toEqual(['zoommtg://join/2'])
    await click('button')
    await reply(ui, OPEN, 'Open')
    await expect.poll(opened).toEqual(['zoommtg://join/2', 'zoommtg://join/1'])
    await click('#file')
    await page.waitForTimeout(400)
    await expect(ui.getByRole('alertdialog')).toHaveCount(0)
    expect(page.url()).toBe(site.url)

    // Mail: a browser is no mail program, so only the sites are on offer. The choice is remembered.
    const MAIL = 'Where do you write email?'
    await app.evaluate(({ session }) => {
      session.defaultSession.protocol.handle(
        'https',
        () => new Response('<title>mail site</title>'),
      )
    })
    await click('#mail')
    await expect(question(ui, MAIL).getByRole('button')).toHaveText([
      'Cancel',
      'Gmail',
      'Outlook',
      'Yahoo Mail',
      'Proton Mail',
    ])
    await ui.waitForTimeout(500)
    await shoot(ui, 'question-mail')
    await reply(ui, MAIL, 'Gmail')
    await expect(tabs).toHaveCount(2)
    const compose = 'mail.google.com/mail/?view=cm&fs=1&tf=cm&to=a%40b.test&subject'
    const address = () => app.windows().map((w) => w.url())
    await expect.poll(address).toContain(`https://${compose.replace('subject', 'su')}=hi%20there`)
    await tabs.nth(1).click({ button: 'middle' })
    await expect(tabs).toHaveCount(1)
    await touch()
    await click('#mail')
    await expect(tabs).toHaveCount(2)
    await expect(question(ui, MAIL)).toHaveCount(0)

    // Changed in the settings to the program for mail, now that there is one.
    await go(ui, 'boogle://settings/search')
    const settings = await pageAt(app, 'boogle://settings')
    await settings.locator('#mailApp select').selectOption('program')
    await programs('org.mozilla.Thunderbird.desktop')
    await tabs.first().click()
    await touch()
    await click('#mail')
    await reply(ui, 'Open org.mozilla.Thunderbird?', 'Open')
    await expect.poll(opened).toEqual(['mailto:a@b.test?subject=hi%20there'])
  } finally {
    await quit(app)
    site.close()
    removeHome(home)
  }
})

test('a page can share what the user picks, and nothing if they cancel', async () => {
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const site = await serve({
    '/': `<title>call</title><button onclick="navigator.mediaDevices.getDisplayMedia({ video: true, audio: true })
      .then((s) => { document.title = 'sharing ' + s.getVideoTracks()[0].readyState }, (e) => { document.title = e.name })">share</button>`,
  })
  const app = await launch(home)
  try {
    const ui = await chromeUi(app)
    // getDisplayMedia needs a secure address, which localhost counts as.
    const url = site.url.replace('127.0.0.1', 'localhost')
    await go(ui, url)
    const page = await pageAt(app, url)
    /** In place of the desktop's own picker. */
    const pick = (something: boolean) =>
      app.evaluate(({ desktopCapturer, webContents }, yes) => {
        process.env.XDG_SESSION_TYPE = 'wayland'
        const wc = webContents.getAllWebContents().find((w) => w.getURL().includes('localhost'))
        desktopCapturer.getSources = async () =>
          // A tab: tests have no screen to share.
          yes && wc ? [wc.mainFrame as unknown as Electron.DesktopCapturerSource] : []
      }, something)
    await pick(false)
    await page.getByRole('button').click()
    await expect.poll(() => page.title()).toMatch(/Error$/)
    await pick(true)
    await page.getByRole('button').click()
    await expect.poll(() => page.title()).toBe('sharing live')
  } finally {
    await quit(app)
    site.close()
    removeHome(home)
  }
})

test('menus are frosted glass over the page, as much as the settings say', async () => {
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const site = await serve({
    '/': `<title>stripes</title><body style="margin:0;height:100vh;background:repeating-linear-gradient(90deg,#f40 0 160px,#08f 160px 320px)">`,
  })
  const app = await launch(home)
  try {
    const ui = await chromeUi(app)
    await go(ui, site.url)
    await expect(ui.getByRole('tab').first()).toContainText('stripes')
    const menu = ui.getByRole('menu', { name: 'Boogle menu' })
    const open = () =>
      expect(async () => {
        if (!(await menu.isVisible())) await ui.getByLabel('Menu').click()
        await expect(menu).toBeVisible({ timeout: 500 })
      }).toPass({ timeout: 10_000 })
    const picture = () =>
      ui.evaluate(() => document.documentElement.style.getPropertyValue('--frost'))
    await open()
    await expect.poll(picture).toContain('data:image')
    await ui.waitForTimeout(400)
    await shoot(ui, 'frost-menu')
    // Also with a wide font every item fits on its own row.
    await ui.addStyleTag({ content: ':root{--font:monospace}' })
    const wrapped = await menu
      .locator('.item span')
      .evaluateAll((all) => all.filter((e) => e.getBoundingClientRect().height > 24).length)
    expect(wrapped).toBe(0)
    await shoot(ui, 'frost-menu-mono')
    // The colours of the page come through, and stay dark enough to read on.
    const colours = await ui.evaluate(
      async (css) => {
        const image = new Image()
        image.src = css.slice(5, -2)
        await image.decode()
        const c = document.createElement('canvas')
        c.width = image.width
        c.height = image.height
        const context = c.getContext('2d') as CanvasRenderingContext2D
        context.drawImage(image, 0, 0)
        return [80, 240].map((x) => [
          ...context.getImageData(((x + 8) * c.width) / innerWidth, c.height / 2, 1, 1).data,
        ])
      },
      (await picture()).replaceAll("'", '"').replace(/url\((?!")(.*)\)/, 'url("$1")'),
    )
    expect(colours[0]?.[0]).toBeGreaterThan((colours[0]?.[2] ?? 255) + 50)
    expect(colours[1]?.[2]).toBeGreaterThan((colours[1]?.[0] ?? 255) + 50)
    await ui.keyboard.press('Escape')
    await expect(menu).toHaveCount(0)
    expect(await picture()).toBe('')

    await go(ui, 'boogle://settings/appearance')
    const settings = await pageAt(app, 'boogle://settings')
    await settings.locator('#menuOpacity select').selectOption('100')
    await expect(settings.locator('#menuOpacity select')).toHaveValue('100')
    await open()
    await ui.waitForTimeout(400)
    expect(await picture()).toBe('')
  } finally {
    await quit(app)
    site.close()
    removeHome(home)
  }
})

test('the window buttons are icons, and can be changed in the settings', async () => {
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const app = await launch(home)
  try {
    const ui = await chromeUi(app)
    const labels = () =>
      ui
        .locator('.controls button')
        .evaluateAll((all) => all.map((b) => b.getAttribute('aria-label')))
    await expect(ui.locator('.controls svg')).toHaveCount(3)
    expect(await labels()).toEqual(['Close window', 'Minimize', 'Maximize'])
    // From the very edge of the window too, next to its round corner.
    const at = (x: number, y: number) =>
      ui.evaluate(
        ([x, y]) =>
          document.elementFromPoint(x as number, y as number)?.closest('button')?.ariaLabel,
        [x, y],
      )
    expect(await at(11, 1)).toBe('Close window')
    await ui.getByLabel('Minimize').hover()
    await ui.waitForTimeout(200)
    await shoot(ui, 'buttons-icons')

    // Appearance leads there too.
    await go(ui, 'boogle://settings/appearance')
    const settings = await pageAt(app, 'boogle://settings')
    await shoot(settings, 'buttons-link')
    await settings
      .locator('a[href="boogle://settings/buttons"]', { hasText: 'left or right' })
      .click()
    await expect(settings.locator('#buttonSide select')).toBeVisible()
    await ui.waitForTimeout(300)
    await shoot(settings, 'buttons-settings')
    await settings.locator('#buttonSide select').selectOption('right')
    await expect.poll(labels).toEqual(['Minimize', 'Maximize', 'Close window'])
    const width = await ui.evaluate(() => innerWidth)
    expect(await at(width - 11, 1)).toBe('Close window')
    await shoot(ui, 'buttons-right')
    await app.evaluate(({ webContents }) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().includes('renderer'))
      wc?.sendInputEvent({ type: 'keyDown', keyCode: 'Z', modifiers: ['control', 'alt'] })
    })
    await expect(ui.locator('.frame.zen')).toHaveCount(1)
    await ui.waitForTimeout(300)
    // Beside back, forward and reload, not on top of them.
    const nav = await ui.locator('.nav').boundingBox()
    const buttons = await ui.locator('.controls').boundingBox()
    expect((nav?.x ?? 0) + (nav?.width ?? 0)).toBeLessThanOrEqual(buttons?.x ?? 0)
    await shoot(ui, 'buttons-zen')

    await settings.locator('#buttonStyle select').selectOption('dots')
    await expect(ui.locator('.controls svg')).toHaveCount(0)
    await settings.locator('#buttonMaximize input').uncheck()
    await expect.poll(labels).toEqual(['Minimize', 'Close window'])
    await settings.locator('#buttonMinimize input').uncheck()
    await settings.locator('#buttonClose input').uncheck()
    await expect(ui.locator('.controls')).toHaveCount(0)
  } finally {
    await quit(app)
    removeHome(home)
  }
})

test('tabs show their page on hover, sites sit in the launcher, and the cleaner cleans', async () => {
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  )
  const server = createServer((req, res) => {
    if (req.url === '/icon.png') return res.writeHead(200, { 'content-type': 'image/png' }).end(png)
    res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'a=1; max-age=9999' })
    res.end(
      `<title>page ${req.url}</title><link rel=icon href=/icon.png><body style="background:teal;color:white"><h1>Hello from ${req.url}</h1><input>`,
    )
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const other = site.replace('127.0.0.1', 'localhost')
  const app = await launch(home)
  const shot = async (page: Page, name: string) => {
    const dir = process.env.BOOGLE_SHOTS
    if (dir) await page.screenshot({ path: join(dir, `${name}.png`) })
  }
  /** Is boogle's own view above the pages? */
  const raised = () =>
    app.evaluate(({ BaseWindow }) => {
      const views = BaseWindow.getAllWindows()[0]?.contentView
        .children as Electron.WebContentsView[]
      return views.at(-1)?.webContents.getURL().includes('renderer/index.html')
    })
  /** Pick from the system menu that opens next. */
  const choose = (label: string) =>
    app.evaluate(({ Menu }, name) => {
      const real = Menu.prototype.popup
      Menu.prototype.popup = function () {
        Menu.prototype.popup = real
        this.items.find((i) => i.label === name)?.click()
      }
    }, label)
  try {
    const ui = await chromeUi(app)
    const tabs = ui.getByRole('tab')
    const preview = ui.getByRole('tooltip')
    await go(ui, `${site}/one`)
    await expect(tabs.first()).toContainText('page /one')
    // Its picture is taken a moment after it has loaded, if it is still on screen.
    await ui.waitForTimeout(1200)
    await ui.getByLabel('New tab').click()
    await go(ui, `${other}/two`)
    await expect(tabs.last()).toContainText('page /two')

    // --- previews ---
    const field = (await pageAt(app, `${other}/two`)).locator('input')
    await field.click()
    await expect
      .poll(
        async () => {
          await ui.mouse.move(700, 60)
          await tabs.first().hover()
          return preview.locator('.page').count()
        },
        { intervals: [900] },
      )
      .toBe(1)
    await expect(preview).toContainText('page /one')
    await expect(preview).toContainText('127.0.0.1')
    await expect(preview).toContainText(/\d MB/)
    await expect.poll(raised).toBe(true)
    await shot(ui, 'preview')
    // Looking doesn't take the keyboard from the page.
    expect(await field.evaluate((e) => document.hasFocus() && document.activeElement === e)).toBe(
      true,
    )
    // The page that is on screen needs no picture.
    await tabs.last().hover()
    await expect(preview).toContainText('page /two')
    await expect(preview.locator('.picture')).toHaveCount(0)
    await tabs.first().click()
    await expect(preview).toHaveCount(0)
    await expect.poll(raised).toBe(false)

    // --- launcher ---
    await expect(ui.locator('.launcher')).toHaveCount(0)
    await ui.getByLabel('Menu', { exact: true }).click()
    await ui.getByRole('menuitemcheckbox', { name: 'Zen Mode' }).click()
    const launcher = ui.locator('.launcher')
    const sites = launcher.locator('.site')
    const picker = ui.getByRole('form', { name: 'Add to launcher' })
    await expect(sites).toHaveCount(0)
    await shot(ui, 'launcher-empty')
    // Several can be added in one go, and taken out again.
    await launcher.getByLabel('Add sites').click()
    await picker.getByRole('checkbox', { name: 'page /one' }).click()
    await picker.getByRole('checkbox', { name: 'page /two' }).click()
    await expect(sites).toHaveCount(2)
    await picker.getByRole('textbox').fill('example.test/a')
    await picker.getByRole('textbox').press('Enter')
    await expect(sites).toHaveCount(3)
    await picker.getByRole('textbox').fill('')
    await shot(ui, 'launcher-picker')
    await picker.getByRole('checkbox', { name: 'page /one' }).click()
    await expect(sites).toHaveCount(2)
    await ui.keyboard.press('Escape')
    await expect(picker).toHaveCount(0)
    // A bookmark dragged onto a button goes in front of it, and stays a bookmark.
    await ui.evaluate(() => window.boogle.bookmarkPage())
    await ui.keyboard.press('Escape')
    const bookmark = ui.locator('.bookmarks').getByLabel('page /one')
    await bookmark.dragTo(sites.first())
    await expect(sites).toHaveCount(3)
    await expect(sites.first()).toHaveAttribute('aria-label', 'page /one')
    await expect(bookmark).toBeVisible()
    await shot(ui, 'launcher-three')
    // Back to one, for what follows.
    await launcher.getByLabel('Add sites').click()
    await picker.getByRole('checkbox', { name: 'page /two' }).first().click()
    await ui.keyboard.press('Escape')
    await choose('Remove from launcher')
    await launcher.getByLabel('example.test/a').click({ button: 'right' })
    await expect(sites).toHaveCount(1)
    await tabs.last().click({ button: 'right' })
    await ui.getByRole('menuitem', { name: 'Add to launcher' }).click()
    await expect(sites).toHaveCount(2)
    await expect(launcher.locator('.icon')).toHaveCount(2)
    // It goes to the tab that has the site, or opens one if none does.
    await launcher.getByLabel('page /two').click()
    await expect(tabs.last()).toHaveAttribute('aria-selected', 'true')
    await expect(tabs).toHaveCount(2)
    await tabs.first().hover()
    await expect(preview).toBeVisible()
    await shot(ui, 'zen-preview')
    await tabs.first().getByLabel('Close tab').click()
    await expect(tabs).toHaveCount(1)
    await launcher.getByLabel('page /one').click()
    await expect(tabs).toHaveCount(2)
    await expect(tabs.last()).toContainText('page /one')
    await choose('Remove from launcher')
    await launcher.getByLabel('page /two').click({ button: 'right' })
    await expect(sites).toHaveCount(1)

    // --- memory and cleaner, on the new tab page ---
    await ui.getByLabel('New tab', { exact: true }).click()
    const home = await pageAt(app, 'boogle://newtab')
    await expect(home.locator('#used')).toHaveText(/\d (MB|GB)/)
    await shot(home, 'memory')
    await home.getByRole('button', { name: 'Sleep background tabs' }).click()
    await expect(home.locator('#said')).toHaveText('Put 2 tabs to sleep.')
    await expect(ui.locator('.tab.asleep')).toHaveCount(2)
    const cookies = () =>
      app.evaluate(async ({ session }) => (await session.defaultSession.cookies.get({})).length)
    expect(await cookies()).toBeGreaterThan(0)
    const panel = home.getByRole('dialog', { name: 'Memory and cleaner' })
    await home.getByRole('button', { name: 'Clean up' }).click()
    await expect(panel.locator('.row')).toHaveCount(1)
    await expect(panel.locator('li')).toHaveCount(4)
    await panel.getByRole('radio', { name: 'Med' }).check()
    await panel.getByText('Start cleaning').click()
    await expect(panel).toContainText('Done. Freed')
    await expect(panel).toContainText('0 visits')
    await shot(home, 'cleaner')
    expect(await cookies()).toBeGreaterThan(0)
    // Erasing the history doesn't blank the launcher.
    await expect(launcher.locator('.icon')).toHaveCount(1)
    // The strongest level asks first.
    await panel.getByRole('radio', { name: 'Max' }).check()
    await panel.getByText('Start cleaning').click()
    await ui.getByRole('button', { name: 'Cancel' }).click()
    await expect(panel).toBeVisible()
    expect(await cookies()).toBeGreaterThan(0)
    await panel.getByText('Start cleaning').click()
    await ui.getByRole('button', { name: 'Clean', exact: true }).click()
    await expect.poll(cookies).toBe(0)
    await expect(panel).toContainText('Done. Freed')
    // Without the page's token nobody gets an answer.
    const status = await home.evaluate(
      async () =>
        (
          await fetch('boogle://newtab/', {
            method: 'POST',
            body: new URLSearchParams({ token: 'x', action: 'memory.info' }),
          })
        ).status,
    )
    expect(status).toBe(403)
    // It can be switched off, also on pages that are open.
    await go(ui, 'boogle://settings/performance')
    const settings = await pageAt(app, 'boogle://settings/performance')
    await settings.locator('#homeMemory input[type=checkbox]').uncheck()
    await ui.getByLabel('New tab', { exact: true }).click()
    const plain = await pageAt(app, 'boogle://newtab')
    await expect(plain.locator('#time')).toBeVisible()
    await expect(plain.locator('#memory')).toHaveCount(0)
  } finally {
    await quit(app)
    server.close()
    removeHome(home)
  }
})
