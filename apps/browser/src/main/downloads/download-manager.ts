import { existsSync } from 'node:fs'
import { basename } from 'node:path'
import type { DownloadAction, DownloadInfo } from '@boogle/protocol'
import { app, type DownloadItem, type Session, shell, type WebContents } from 'electron'
import type { AskUser } from '../external'
import { isInsecure } from '../net/site-guard'
import { refererFor } from '../url'
import { uniquePath } from './paths'
import { isProgram } from './risk'

interface Entry {
  id: number
  /** Windows only list the downloads of their own session, so private ones stay private. */
  ses: Session
  item: DownloadItem
  path: string
  state: DownloadInfo['state']
  /** The site it came from. */
  host: string
  program: boolean
  insecure: boolean
  /** Its private window is gone, so it isn't listed any more once it has finished. */
  leftover?: boolean
}

const stateOf = (s: ReturnType<DownloadItem['getState']>): DownloadInfo['state'] => s

/** Saves downloads where the user says, or in ~/Downloads (never overwriting), and reports progress to the chrome UI. */
export class DownloadManager {
  private entries: Entry[] = []
  private nextId = 1
  private timer: NodeJS.Timeout | null = null
  /** Downloads that were asked for with "Save as" and are about to start. */
  private readonly asking = new Set<string>()

  constructor(
    private readonly onChange: () => void,
    private readonly ask: AskUser,
    /** Should every download ask where it goes? */
    private readonly askWhere: () => boolean,
  ) {}

  /** Download something from a page after asking where to put it and what to call it. */
  saveAs(wc: WebContents, url: string, page: string): void {
    this.asking.add(url)
    const referer = refererFor(page, url)
    wc.downloadURL(url, referer ? { headers: { Referer: referer } } : undefined)
  }

  attach(ses: Session): void {
    ses.on('will-download', (_e, item) => {
      const path = uniquePath(app.getPath('downloads'), item.getFilename(), existsSync)
      const image = this.asking.delete(item.getURLChain()[0] ?? item.getURL())
      if (image || this.askWhere()) {
        // Without a path Electron opens the system's dialog, which also asks before overwriting.
        item.setSaveDialogOptions({
          title: image ? 'Save image as' : 'Save file as',
          defaultPath: path,
        })
        this.follow(item, ses)
        return
      }
      item.setSavePath(path)
      this.add(item, path, ses)
    })
  }

  /** Lists a download once the user has chosen where it goes. Cancelling the dialog leaves no trace. */
  private follow(item: DownloadItem, ses: Session): void {
    const chosen = (): void => {
      const path = item.getSavePath()
      if (!path) return
      item.off('updated', chosen)
      item.off('done', chosen)
      this.add(item, path, ses)
    }
    item.on('updated', chosen)
    item.once('done', chosen)
  }

  private add(item: DownloadItem, path: string, ses: Session): void {
    const entry: Entry = {
      id: this.nextId++,
      ses,
      item,
      path,
      state: stateOf(item.getState()),
      host: URL.parse(item.getURL())?.hostname ?? '',
      program: isProgram(path),
      // One unencrypted step on the way is enough to change the file.
      insecure: item.getURLChain().some(isInsecure),
    }
    this.entries.unshift(entry)
    item.on('updated', (_ev, state) => {
      entry.state = state === 'interrupted' ? 'interrupted' : 'progressing'
      this.notify()
    })
    item.once('done', (_ev, state) => {
      entry.state = stateOf(state)
      if (entry.leftover) this.entries = this.entries.filter((e) => e !== entry)
      this.notify()
    })
    this.notify()
  }

  list(ses: Session): DownloadInfo[] {
    return this.of(ses).map((e) => ({
      id: e.id,
      name: basename(e.path),
      received: e.item.getReceivedBytes(),
      total: e.item.getTotalBytes(),
      state: e.state,
      program: e.program,
      insecure: e.insecure,
    }))
  }

  private of(ses: Session): Entry[] {
    return this.entries.filter((e) => e.ses === ses)
  }

  /** A private window closed. What is still running moves to the normal windows, where it can be stopped. */
  closed(ses: Session, normal: Session): void {
    this.entries = this.entries.filter((e) => e.ses !== ses || e.state === 'progressing')
    for (const e of this.of(ses)) {
      e.ses = normal
      e.leftover = true
    }
    this.notify()
  }

  finished(ses: Session): number {
    return this.of(ses).filter((e) => e.state !== 'progressing').length
  }

  act(ses: Session, a: DownloadAction): void {
    if (a.type === 'clear') {
      this.entries = this.entries.filter((e) => e.ses !== ses || e.state === 'progressing')
      this.notify()
      return
    }
    const e = this.of(ses).find((x) => x.id === a.id)
    if (!e) return
    if (a.type === 'open' && e.state === 'completed') void this.open(e)
    else if (a.type === 'show') shell.showItemInFolder(e.path)
    else if (a.type === 'cancel' && e.state === 'progressing') e.item.cancel()
    else if (a.type === 'remove' && e.state !== 'progressing') {
      this.entries = this.entries.filter((x) => x !== e)
      this.notify()
    }
  }

  /** Files that run programs are only opened after a question. */
  private async open(e: Entry): Promise<void> {
    if (e.program) {
      const from = e.host ? ` It came from ${e.host}.` : ''
      const changed = e.insecure
        ? ' The connection was not encrypted, so it may have been changed.'
        : ''
      const answer = await this.ask({
        icon: 'download',
        title: `Open ${basename(e.path)}?`,
        detail: `This kind of file can run programs on your computer. Only open it if you trust where it came from.${from}${changed}`,
        buttons: [{ label: 'Cancel' }, { label: 'Open anyway', look: 'danger' }],
      })
      if (answer !== 1) return
    }
    await shell.openPath(e.path)
  }

  private notify(): void {
    if (this.timer) return
    this.timer = setTimeout(() => {
      this.timer = null
      this.onChange()
    }, 100)
  }
}
