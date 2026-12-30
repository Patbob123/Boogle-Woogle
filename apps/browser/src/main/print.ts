import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, type BaseWindow, dialog, type WebContents } from 'electron'

const PDF_VIEWER = 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/'

/** Is Chromium's PDF viewer showing in the page? */
const isPdf = (wc: WebContents): boolean =>
  wc.mainFrame.frames.some((f) => f.url.startsWith(PDF_VIEWER))

export function fileName(title: string, extension: string): string {
  const safe = title.replace(/[\s/\\\p{Cc}]+/gu, ' ').replace(/^[. ]+/, '')
  return `${safe.slice(0, 100).trim() || 'page'}.${extension}`
}

export async function savePdf(wc: WebContents, win: BaseWindow): Promise<void> {
  // It is one already.
  if (isPdf(wc)) return wc.downloadURL(wc.getURL())
  const { canceled, filePath } = await dialog.showSaveDialog(win, {
    title: 'Save page as PDF',
    defaultPath: join(app.getPath('downloads'), fileName(wc.getTitle(), 'pdf')),
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  })
  if (canceled || !filePath || wc.isDestroyed()) return
  try {
    await writeFile(filePath, await wc.printToPDF({ printBackground: true }))
  } catch (e) {
    dialog.showErrorBox('Could not save the PDF', e instanceof Error ? e.message : String(e))
  }
}

/** The system's print dialog. Without a printer Chromium shows nothing at all, so then save a PDF. */
export async function print(wc: WebContents, win: BaseWindow): Promise<void> {
  const printers = await wc.getPrintersAsync().catch(() => [])
  if (wc.isDestroyed()) return
  if (printers.length) wc.print()
  else await savePdf(wc, win)
}
