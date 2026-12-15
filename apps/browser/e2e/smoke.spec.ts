import { _electron as electron, expect, test } from '@playwright/test'

test('window opens and the chrome UI renders', async () => {
  const app = await electron.launch({ args: ['.', '--no-sandbox'] })
  try {
    const win = await app.firstWindow()
    await expect(win.locator('input')).toBeVisible()
  } finally {
    await app.close()
  }
})
