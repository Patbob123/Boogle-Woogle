import { defineConfig } from '@playwright/test'

// @relaunch: Playwright can't attach to a packaged browser that restores a tab without a page, so
// `test:packaged` leaves those out.
export default defineConfig({
  testDir: 'e2e',
  timeout: 30_000,
  fullyParallel: true,
  workers: 3,
  reporter: 'list',
  projects: [
    { name: 'parallel', grepInvert: /@alone/ },
    // Only one window on a desktop has the keyboard, so tests about focus can't share it.
    { name: 'alone', grep: /@alone/, dependencies: ['parallel'], fullyParallel: false, workers: 1 },
  ],
})
