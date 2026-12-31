import { totalmem } from 'node:os'
import type { CleanLevel, MemoryAction, MemoryInfo } from '@boogle/protocol'
import type { Session } from 'electron'
import { formatBytes } from '../format'
import type { AskUser } from './external'
import { processMemory } from './memory'
import type { Profile } from './profile'
import { clearData } from './profile/site-data'
import type { TabManager } from './tabs/tab-manager'

export interface CleanerDeps {
  session: Session
  /** null in a private window, where only its own session is cleaned. */
  profile: Profile | null
  tabs: TabManager
  downloads: { finished(): number; clear(): void }
  ask: AskUser
  /** Put idle tabs of all windows to sleep; returns how many. */
  sleep(): Promise<number>
}

const count = (n: number, one: string, many: string) =>
  `${n.toLocaleString('en')} ${n === 1 ? one : many}`

export async function memoryInfo(d: CleanerDeps, all: boolean): Promise<MemoryInfo> {
  const processes = await processMemory()
  const used = [...processes.values()].reduce((a, b) => a + b, 0)
  const info: MemoryInfo = {
    used: formatBytes(used),
    computer: formatBytes(totalmem()),
    share: Math.min(1, used / totalmem()),
    tabs: d.tabs
      .memory(processes)
      .sort((a, b) => b.bytes - a.bytes)
      .slice(0, 5)
      .flatMap(({ id, bytes }) => {
        const tab = d.tabs.page(id)
        return tab
          ? [{ id, title: tab.title || 'New tab', icon: tab.icon, size: formatBytes(bytes) }]
          : []
      }),
  }
  if (!all) return info
  const [cache, cookies] = await Promise.all([d.session.getCacheSize(), d.session.cookies.get({})])
  info.parts = [
    { level: 'min', name: 'Saved files (cache)', size: formatBytes(cache) },
    {
      level: 'min',
      name: 'List of downloads',
      size: count(d.downloads.finished(), 'entry', 'entries'),
    },
    {
      level: 'max',
      name: 'Cookies and site data',
      size: count(cookies.length, 'cookie', 'cookies'),
    },
  ]
  if (d.profile)
    info.parts.splice(2, 0, {
      level: 'med',
      name: 'History',
      size: count(d.profile.history.count(), 'visit', 'visits'),
    })
  return info
}

/** Does what the memory card asks for. The answer goes to the page as JSON. */
export async function runMemoryAction(
  d: CleanerDeps,
  a: MemoryAction,
): Promise<MemoryInfo | { said: string }> {
  switch (a.action) {
    case 'memory.info':
      return memoryInfo(d, a.all)
    case 'memory.tab':
      d.tabs.activate(a.id)
      return { said: '' }
    case 'memory.sleep': {
      const n = await d.sleep()
      return {
        said: n
          ? `Put ${count(n, 'tab', 'tabs')} to sleep.`
          : 'No tab could sleep: they are in use, pinned, or have something unsaved.',
      }
    }
    case 'memory.clean': {
      const freed = await clean(d, a.level)
      return { said: freed === null ? '' : `Done. Freed ${formatBytes(freed)} of saved files.` }
    }
  }
}

/** Returns how many bytes of saved files it freed, or null if the user thought better of it. */
export async function clean(d: CleanerDeps, level: CleanLevel): Promise<number | null> {
  if (level === 'max') {
    const answer = await d.ask({
      icon: 'fire',
      title: 'Clean everything?',
      detail:
        'You will be signed out of every website, and what sites have stored here is erased. It can’t be undone.\n\nYour tabs, bookmarks, settings and downloaded files stay.',
      buttons: [{ label: 'Cancel' }, { label: 'Clean', look: 'danger' }],
    })
    if (answer !== 1) return null
  }
  const before = await d.session.getCacheSize()
  if (d.profile)
    await clearData(d.session, d.profile, {
      action: 'data.clear',
      range: 'all',
      cache: true,
      history: level !== 'min',
      cookies: level === 'max',
      permissions: false,
    })
  else {
    await d.session.clearCache()
    if (level === 'max') await d.session.clearStorageData()
  }
  d.downloads.clear()
  return Math.max(0, before - (await d.session.getCacheSize()))
}
