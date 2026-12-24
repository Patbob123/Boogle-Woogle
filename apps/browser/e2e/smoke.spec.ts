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
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { FiltersEngine } from '@ghostery/adblocker'
import {
  type ElectronApplication,
  _electron as electron,
  expect,
  type Page,
  test,
} from '@playwright/test'

/** Page views are windows to Playwright too; the chrome UI is the one loaded from the renderer bundle. */
async function chromeUi(app: ElectronApplication): Promise<Page> {
  for (let i = 0; i < 100; i++) {
    for (const w of app.windows()) if (w.url().includes('renderer/index.html')) return w
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error('chrome UI never appeared')
}

/** Every test gets its own home, so none of them touches the real boogle profile. */
function launch(home: string): Promise<ElectronApplication> {
  // Fresh filter lists of our own, so tests never download the real ones.
  const dir = join(home, '.config', 'boogle')
  if (!existsSync(join(dir, 'adblock.bin'))) {
    mkdirSync(dir, { recursive: true })
    const engine = FiltersEngine.parse('/ads.js$script\n###promo\n##.sponsored-box')
    writeFileSync(join(dir, 'adblock.bin'), engine.serialize())
  }
  return electron.launch({
    args: ['.'],
    // As in real use; extension service workers don't get their APIs without it.
    chromiumSandbox: true,
    env: { ...process.env, HOME: home, XDG_CONFIG_HOME: join(home, '.config') },
  })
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
    await app.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('new tab page loads and downloads are saved and listed', async () => {
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  // With no user-dirs config, Electron falls back to $HOME itself as the download folder.
  const dir = home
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

    if (await ui.locator('.display').count()) await ui.locator('.display').click()
    await ui.locator('input').fill(`http://127.0.0.1:${port}/file.txt`)
    await ui.locator('input').press('Enter')

    await expect(ui.getByLabel('Downloads')).toBeVisible()
    await expect.poll(() => existsSync(join(dir, 'file.txt'))).toBe(true)
    expect(readFileSync(join(dir, 'file.txt'), 'utf8')).toBe('hello')

    await ui.getByLabel('Downloads').click()
    await expect(ui.getByRole('button', { name: 'Folder' })).toBeVisible()
  } finally {
    await app.close()
    server.close()
    rmSync(home, { recursive: true, force: true })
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
    await app.close()
    server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('tabs show icons, also before a restored tab has loaded; holding reload offers a hard one', async () => {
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
    await app.close()
    const loads = caching.length
    app = await launch(home)
    const again = await chromeUi(app)
    await expect(again.locator('.tab.asleep img')).toHaveAttribute('src', /^data:image\/svg/)
    expect(caching.length).toBe(loads)
  } finally {
    await app.close()
    server.close()
    rmSync(home, { recursive: true, force: true })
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
    await app.evaluate(({ Menu }) => {
      const build = Menu.buildFromTemplate
      Menu.buildFromTemplate = (template) => {
        const menu = build(template)
        menu.popup = () => menu.items.find((i) => i.label.startsWith('Save page as PDF'))?.click()
        return menu
      }
    })
    await ui.getByLabel('Menu', { exact: true }).click()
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
    await app.close()
    server.close()
    rmSync(home, { recursive: true, force: true })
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
    await app.close()
    server.close()
    rmSync(home, { recursive: true, force: true })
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
    await app.close()
    server.close()
    rmSync(home, { recursive: true, force: true })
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

test('history is recorded and removable, settings persist', async () => {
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

    await go(ui, 'boogle://settings')
    const settings = await pageAt(app, 'boogle://settings')
    await settings.locator('select[name=searchEngine]').selectOption('brave')
    await settings.getByRole('button', { name: 'Save' }).click()
    await expect(settings.locator('select[name=searchEngine]')).toHaveValue('brave')

    await app.close()
    app = await launch(home)
    ui = await chromeUi(app)
    await go(ui, 'boogle://settings')
    const again = await pageAt(app, 'boogle://settings')
    await expect(again.locator('select[name=searchEngine]')).toHaveValue('brave')
  } finally {
    await app.close()
    server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('bookmarks: star, bar, import and remove', async () => {
  const server = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' })
    res.end('<title>Keep me</title>hi')
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const port = (server.address() as AddressInfo).port
  const home = mkdtempSync(join(tmpdir(), 'boogle-home-'))
  const file = join(home, 'export.html')
  writeFileSync(file, '<DL><p><DT><A HREF="https://imported.example/">From Firefox</A></DL>')
  const app = await launch(home)
  try {
    const ui = await chromeUi(app)
    await go(ui, `http://127.0.0.1:${port}/`)
    await expect(ui.getByRole('tab').first()).toContainText('Keep me')
    await ui.getByLabel('Bookmark this page').click()
    await expect(ui.getByLabel('Remove bookmark')).toBeVisible()

    await shortcut(app, 'B', ['control', 'shift'])
    await expect(ui.locator('.bookmarks').getByText('Keep me')).toBeVisible()

    await app.evaluate(({ dialog }, path) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] })
    }, file)
    await go(ui, 'boogle://bookmarks')
    const manager = await pageAt(app, 'boogle://bookmarks')
    await manager.getByRole('button', { name: /Import/ }).click()
    await expect(manager.getByText('From Firefox')).toBeVisible()
    await expect(ui.locator('.bookmarks').getByText('Imported')).toBeVisible()

    await manager.getByRole('button', { name: 'Remove' }).first().click()
    await expect(ui.locator('.bookmarks').getByText('Keep me')).toHaveCount(0)
    await expect(manager.getByText('Keep me')).toHaveCount(0)
    await expect(manager.getByText('From Firefox')).toBeVisible()
  } finally {
    await app.close()
    server.close()
    rmSync(home, { recursive: true, force: true })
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
    await go(ui, 'boogle://settings')
    const settings = await pageAt(app, 'boogle://settings')
    await settings.getByLabel(/suggestions from the search engine/).uncheck()
    await settings.getByRole('button', { name: 'Save' }).click()
    await expect(settings.getByLabel(/suggestions from the search engine/)).not.toBeChecked()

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
    await app.close()
    server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

for (const how of ['quit', 'crash'] as const) {
  test(`tabs come back after a ${how}`, async () => {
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
        proc.kill('SIGKILL')
        await gone
      } else await app.close()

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
      await app.close()
      server.close()
      rmSync(home, { recursive: true, force: true })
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
    await ui.getByRole('button', { name: 'Reset' }).click()
    await expect(ui.getByText('No permissions granted or blocked.')).toBeVisible()
    await ui.keyboard.press('Escape')

    await ui.getByLabel('Reload').click()
    await expect(prompt).toBeVisible()
    await prompt.getByRole('button', { name: 'Allow' }).click()
    await expect(tab).toContainText('got granted')
  } finally {
    await app.close()
    server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('private windows share nothing with the profile; cookies can be removed', async () => {
  const seen: (string | undefined)[] = []
  const server = createServer((req, res) => {
    if (req.url === '/private') seen.push(req.headers.cookie)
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

    await app.close()
    app = await launch(home)
    ui = await chromeUi(app)
    await expect.poll(() => uis().length).toBe(1)
    await expect(ui.getByText('Private')).toHaveCount(0)
  } finally {
    await app.close()
    server.close()
    rmSync(home, { recursive: true, force: true })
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
    await ui.getByRole('button', { name: 'Turn off here' }).click()
    await expect(ui.getByRole('tab').first()).toContainText('ad ran')
    await expect(ui.getByText('1 blocked')).toHaveCount(0)
    await expect(page.getByText('promo')).toBeVisible()

    // Remembered after a restart, and reversible.
    await app.close()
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
    await ui.getByRole('button', { name: 'Turn on' }).click()
    await expect(ui.getByText('1 blocked')).toBeVisible()
    page = await pageAt(app, site)
    await expect(page.getByText('promo')).toBeHidden()
  } finally {
    await app.close()
    server.close()
    rmSync(home, { recursive: true, force: true })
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

    // Still there after a restart; restored background tabs stay unloaded.
    await app.close()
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
    await app.close()
    server.close()
    rmSync(home, { recursive: true, force: true })
  }
})

test('colours follow the theme file while running, and the settings', async () => {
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
      p.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n), name)
    await expect.poll(() => colour(ui, '--accent')).toBe('#11aa22')
    const newtab = await pageAt(app, 'boogle://newtab')
    expect(await colour(newtab, '--accent')).toBe('#11aa22')

    conf('#cc3300')
    await expect.poll(() => colour(ui, '--accent')).toBe('#cc3300')
    await expect.poll(() => colour(newtab, '--accent')).toBe('#cc3300')

    await go(ui, 'boogle://settings')
    const settings = await pageAt(app, 'boogle://settings')
    await settings.locator('select[name=theme]').selectOption('light')
    await settings.getByRole('button', { name: 'Save' }).click()
    await expect.poll(() => colour(ui, '--text')).toBe('#2b1b38')
    await expect.poll(() => colour(settings, '--text')).toBe('#2b1b38')
    await expect
      .poll(() => settings.evaluate(() => matchMedia('(prefers-color-scheme: light)').matches))
      .toBe(true)
  } finally {
    await app.close()
    rmSync(home, { recursive: true, force: true })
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
    expect(await stack()).toEqual({ y: 76, top: 'page' })

    await go(ui, url)
    await expect.poll(stack).toEqual({ y: 8, top: 'page' })
    await expect.poll(shown).toBe(false)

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
    await ui.mouse.move(400, 50)
    await ui.waitForTimeout(300)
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
    await expect.poll(stack).toEqual({ y: 76, top: 'page' })
    await expect.poll(shown).toBe(true)
  } finally {
    await app.close()
    server.close()
    rmSync(home, { recursive: true, force: true })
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
    await app.close()
    server.close()
    rmSync(home, { recursive: true, force: true })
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

    await app.close()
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

    await app.close()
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
    await app.close()
    rmSync(home, { recursive: true, force: true })
  }
})
