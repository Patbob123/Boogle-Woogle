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
