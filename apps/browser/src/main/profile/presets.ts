import { type Preset, type PresetTab, TabGroup } from '@boogle/protocol'
import { z } from 'zod'
import { arrange } from '../tabs/groups'
import { isTabUrl } from '../url'
import type { Db } from './db'

const Content = z.object({
  tabs: z.array(
    z.object({
      id: z.number().int(),
      title: z.string(),
      url: z.string().refine(isTabUrl),
      icon: z.string().nullable(),
      group: z.number().int().nullable(),
    }),
  ),
  groups: z.array(TabGroup),
})
type Content = z.infer<typeof Content>

/** Tabs on their way into a preset. `group` is the id of one of `groups`. */
export interface Incoming {
  tabs: Omit<PresetTab, 'id'>[]
  groups: TabGroup[]
}

export const MAX_PRESETS = 200
export const MAX_PRESET_TABS = 200

const nextId = (all: { id: number }[]) => Math.max(0, ...all.map((x) => x.id)) + 1

/** Groups stay together, in the place of their first tab, and go when they are empty. */
function tidy({ tabs, groups }: Content): Content {
  return {
    tabs: arrange(tabs),
    groups: groups.filter((g) => tabs.some((t) => t.group === g.id)),
  }
}

function insert(tabs: PresetTab[], added: PresetTab[], before: number | null): PresetTab[] {
  const rest = tabs.filter((t) => !added.some((a) => a.id === t.id))
  const at = rest.findIndex((t) => t.id === before)
  rest.splice(at < 0 ? rest.length : at, 0, ...added)
  return rest
}

/** Named sets of tabs, in order and with their groups, that can be opened together. */
export class PresetStore {
  constructor(
    private readonly db: Db,
    private readonly onChange: () => void = () => {},
  ) {}

  all(): Preset[] {
    const rows = this.db.prepare('SELECT id, name, content FROM presets ORDER BY id').all() as {
      id: number
      name: string
      content: string
    }[]
    return rows.map(({ id, name, content }) => ({ id, name, ...read(content) }))
  }

  get(id: number): Preset | undefined {
    return this.all().find((p) => p.id === id)
  }

  create(name: string, incoming: Incoming = { tabs: [], groups: [] }): void {
    if (this.all().length >= MAX_PRESETS) return
    const { lastInsertRowid } = this.db
      .prepare('INSERT INTO presets (name, content) VALUES (?, ?)')
      .run(name, JSON.stringify({ tabs: [], groups: [] }))
    this.add(Number(lastInsertRowid), incoming)
  }

  rename(id: number, name: string): void {
    this.db.prepare('UPDATE presets SET name = ? WHERE id = ?').run(name, id)
    this.onChange()
  }

  remove(id: number): void {
    this.db.prepare('DELETE FROM presets WHERE id = ?').run(id)
    this.onChange()
  }

  /** In front of a tab, or at the end. `into`: a group of the preset, for tabs that bring none. */
  add(id: number, incoming: Incoming, before: number | null = null, into: number | null = null) {
    this.edit(id, ({ tabs, groups }) => {
      const firstGroup = nextId(groups)
      const firstTab = nextId(tabs)
      const own = incoming.groups.map((g, i) => ({ ...g, id: firstGroup + i }))
      const groupOf = (old: number | null) => {
        const i = incoming.groups.findIndex((g) => g.id === old)
        return own[i]?.id ?? (groups.some((g) => g.id === into) ? into : null)
      }
      const added = incoming.tabs
        .slice(0, Math.max(0, MAX_PRESET_TABS - tabs.length))
        .map((t, i) => ({ ...t, id: firstTab + i, group: groupOf(t.group) }))
      return { tabs: insert(tabs, added, before), groups: [...groups, ...own] }
    })
  }

  renameTab(id: number, tab: number, title: string): void {
    this.edit(id, (c) => ({
      ...c,
      tabs: c.tabs.map((t) => (t.id === tab ? { ...t, title } : t)),
    }))
  }

  removeTab(id: number, tab: number): void {
    this.edit(id, (c) => ({ ...c, tabs: c.tabs.filter((t) => t.id !== tab) }))
  }

  placeTab(id: number, tab: number, before: number | null, group: number | null): void {
    this.edit(id, (c) => {
      const moved = c.tabs.find((t) => t.id === tab)
      if (!moved || before === tab) return c
      const to = c.groups.some((g) => g.id === group) ? group : null
      return { ...c, tabs: insert(c.tabs, [{ ...moved, group: to }], before) }
    })
  }

  placeGroup(id: number, group: number, before: number | null): void {
    this.edit(id, (c) => {
      const moved = c.tabs.filter((t) => t.group === group)
      if (moved.some((t) => t.id === before)) return c
      return { ...c, tabs: insert(c.tabs, moved, before) }
    })
  }

  private edit(id: number, change: (c: Content) => Content): void {
    const row = this.db.prepare('SELECT content FROM presets WHERE id = ?').get(id) as
      | { content: string }
      | undefined
    if (!row) return
    const content = JSON.stringify(tidy(change(read(row.content))))
    this.db.prepare('UPDATE presets SET content = ? WHERE id = ?').run(content, id)
    this.onChange()
  }
}

function read(json: string): Content {
  try {
    const parsed = Content.safeParse(JSON.parse(json))
    if (parsed.success) return parsed.data
  } catch {}
  return { tabs: [], groups: [] }
}
