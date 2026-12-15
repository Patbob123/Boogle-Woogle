import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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

test('window opens, tabs open and close from the chrome UI', async () => {
  const app = await electron.launch({ args: ['.', '--no-sandbox'] })
  try {
    const ui = await chromeUi(app)
    await expect(ui.getByRole('tab')).toHaveCount(1)
    await ui.getByLabel('New tab').click()
    await expect(ui.getByRole('tab')).toHaveCount(2)
    await ui.getByRole('tab').last().getByLabel('Close tab').click()
    await expect(ui.getByRole('tab')).toHaveCount(1)
  } finally {
    await app.close()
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
  const app = await electron.launch({
    args: ['.', '--no-sandbox'],
    env: { ...process.env, HOME: home, XDG_CONFIG_HOME: join(home, '.config') },
  })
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
