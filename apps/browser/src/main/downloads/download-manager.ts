import { existsSync } from 'node:fs'
import type { DownloadAction, DownloadInfo } from '@boogle/protocol'
import { app, type DownloadItem, type Session, shell } from 'electron'
import type { AskUser } from '../external'
import { isInsecure } from '../net/site-guard'
import { uniquePath } from './paths'
import { isProgram } from './risk'

interface Entry {
  id: number
  item: DownloadItem
  path: string
  state: DownloadInfo['state']
  /** The site it came from. */
  host: string
  program: boolean
  insecure: boolean
}

/** Saves downloads to ~/Downloads (never overwriting) and reports progress to the chrome UI. */
export class DownloadManager {
  private entries: Entry[] = []
  private nextId = 1
  private timer: NodeJS.Timeout | null = null

  constructor(
    private readonly onChange: (list: DownloadInfo[]) => void,
    private readonly ask: AskUser,
  ) {}

  attach(ses: Session): void {
    ses.on('will-download', (_e, item) => {
      const path = uniquePath(app.getPath('downloads'), item.getFilename(), existsSync)
      item.setSavePath(path)
      const entry: Entry = {
        id: this.nextId++,
        item,
        path,
        state: 'progressing',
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
        entry.state =
          state === 'completed' ? 'completed' : state === 'cancelled' ? 'cancelled' : 'interrupted'
        this.notify()
      })
      this.notify()
    })
  }

  list(): DownloadInfo[] {
    return this.entries.map((e) => ({
      id: e.id,
      name: e.path.split('/').pop() ?? 'download',
      received: e.item.getReceivedBytes(),
      total: e.item.getTotalBytes(),
      state: e.state,
      program: e.program,
      insecure: e.insecure,
    }))
  }

  act(a: DownloadAction): void {
    if (a.type === 'clear') {
      this.entries = this.entries.filter((e) => e.state === 'progressing')
      this.notify()
      return
    }
    const e = this.entries.find((x) => x.id === a.id)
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
        title: `Open ${e.path.split('/').pop()}?`,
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
      this.onChange(this.list())
    }, 100)
  }
}
