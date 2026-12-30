import { totalmem } from 'node:os'
import type { CleanerInfo, CleanLevel } from '@boogle/protocol'
import type { Session } from 'electron'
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
}

export async function cleanerInfo(d: CleanerDeps): Promise<CleanerInfo> {
  const processes = await processMemory()
  const [cache, cookies] = await Promise.all([d.session.getCacheSize(), d.session.cookies.get({})])
  return {
    memory: [...processes.values()].reduce((a, b) => a + b, 0),
    computer: totalmem(),
    tabs: d.tabs.memory(processes).sort((a, b) => b.bytes - a.bytes),
    cache,
    cookies: cookies.length,
    history: d.profile?.history.count() ?? null,
    downloads: d.downloads.finished(),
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
