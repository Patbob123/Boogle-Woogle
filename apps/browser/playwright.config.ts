import { defineConfig } from '@playwright/test'

// @relaunch: Playwright can't attach to a packaged browser that restores a tab without a page, so
// `test:packaged` leaves those out. Here, because the projects' own filters override `--grep-invert`.
const skipped = process.env.BOOGLE_BIN ? /@alone|@relaunch/ : /@alone/

export default defineConfig({
  testDir: 'e2e',
  timeout: 30_000,
  fullyParallel: true,
  workers: 3,
  reporter: 'list',
  projects: [
    { name: 'parallel', grepInvert: skipped },
    // Only one window on a desktop has the keyboard, so tests about focus can't share it.
    { name: 'alone', grep: /@alone/, dependencies: ['parallel'], fullyParallel: false, workers: 1 },
  ],
})
