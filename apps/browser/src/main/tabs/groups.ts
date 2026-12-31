import type { GroupColour, TabGroup } from '@boogle/protocol'

export interface Groupable {
  pinned?: boolean
  group: number | null
}

/** Pinned tabs come first and are in no group; a group's tabs stay together, where its first one is. */
export function arrange<T extends Groupable>(tabs: T[]): T[] {
  const out: T[] = tabs.filter((t) => t.pinned)
  for (const t of out) t.group = null
  const done = new Set<number>()
  for (const t of tabs) {
    if (t.pinned) continue
    if (t.group === null) out.push(t)
    else if (!done.has(t.group)) {
      done.add(t.group)
      out.push(...tabs.filter((x) => x.group === t.group))
    }
  }
  return out
}

/** The next colour that isn't used yet, or the first again. */
export function nextColour(all: readonly GroupColour[], groups: TabGroup[]): GroupColour {
  const used = new Set(groups.map((g) => g.colour))
  return all.find((c) => !used.has(c)) ?? (all[groups.length % all.length] as GroupColour)
}
