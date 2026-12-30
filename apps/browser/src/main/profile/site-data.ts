import type { PageAction } from '@boogle/protocol'
import type { Cookie, Session } from 'electron'
import type { Profile } from '.'

const bare = (domain: string) => domain.replace(/^\./, '')

/** How many cookies each site has, by domain. */
export async function cookieSites(ses: Session): Promise<{ domain: string; cookies: number }[]> {
  const counts = new Map<string, number>()
  for (const c of await ses.cookies.get({})) {
    const d = bare(c.domain ?? '')
    if (d) counts.set(d, (counts.get(d) ?? 0) + 1)
  }
  return [...counts]
    .map(([domain, cookies]) => ({ domain, cookies }))
    .sort((a, b) => a.domain.localeCompare(b.domain))
}

/** Remove one site's cookies, and the storage of its default-port origins. */
export async function removeSite(ses: Session, domain: string): Promise<void> {
  for (const c of await ses.cookies.get({})) {
    if (bare(c.domain ?? '') !== domain) continue
    const scheme = c.secure ? 'https' : 'http'
    await ses.cookies.remove(`${scheme}://${domain}${c.path ?? '/'}`, c.name)
  }
  for (const scheme of ['https', 'http'])
    await ses.clearStorageData({ origin: `${scheme}://${domain}` })
  await ses.cookies.flushStore()
}

/** The cookies a site can read: its own, and those shared by the whole domain it belongs to. */
export async function siteCookies(ses: Session, origin: string): Promise<Cookie[]> {
  const { hostname } = new URL(origin)
  return (await ses.cookies.get({})).filter((c) => {
    const d = bare(c.domain ?? '')
    return d === hostname || (!c.hostOnly && !!d && hostname.endsWith(`.${d}`))
  })
}

/** Delete those cookies, and what the site has stored. */
export async function clearSite(ses: Session, origin: string): Promise<void> {
  for (const c of await siteCookies(ses, origin))
    await ses.cookies.remove(
      `${c.secure ? 'https' : 'http'}://${bare(c.domain ?? '')}${c.path ?? '/'}`,
      c.name,
    )
  await ses.clearStorageData({ origin })
  await ses.cookies.flushStore()
}

const RANGES = { hour: 3_600_000, day: 86_400_000, week: 7 * 86_400_000 }

export async function clearData(
  ses: Session,
  profile: Profile,
  a: Extract<PageAction, { action: 'data.clear' }>,
): Promise<void> {
  if (a.history) {
    const since = a.range === 'all' ? 0 : Date.now() - RANGES[a.range]
    profile.history.clearSince(since)
    profile.favicons.clearSince(since)
  }
  if (a.permissions) profile.permissions.clear()
  if (a.cookies) {
    await ses.clearStorageData()
    await ses.clearAuthCache()
    await ses.cookies.flushStore()
  }
  if (a.cache) await ses.clearCache()
}
