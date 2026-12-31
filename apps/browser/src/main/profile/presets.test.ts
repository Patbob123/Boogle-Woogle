import type { TabGroup } from '@boogle/protocol'
import { expect, test } from 'vitest'
import { openDb } from './db'
import { type Incoming, PresetStore } from './presets'

const tab = (title: string, group: number | null = null) => ({
  title,
  url: `https://${title.toLowerCase()}.test/`,
  icon: null,
  group,
})
const group = (id: number, name: string): TabGroup => ({
  id,
  name,
  colour: 'blue',
  collapsed: false,
})
/** "A Notes[B C] D" */
function look(s: PresetStore, id: number): string {
  const p = s.get(id)
  if (!p) return 'gone'
  const out: string[] = []
  p.tabs.forEach((t, i) => {
    const g = p.groups.find((x) => x.id === t.group)
    const starts = g && p.tabs[i - 1]?.group !== g.id
    const ends = g && p.tabs[i + 1]?.group !== g.id
    out.push(`${starts ? `${g.name}[` : ''}${t.title}${ends ? ']' : ''}`)
  })
  return out.join(' ')
}
const idOf = (s: PresetStore, id: number, title: string) =>
  s.get(id)?.tabs.find((t) => t.title === title)?.id ?? -1
const SCHOOL: Incoming = {
  tabs: [tab('A'), tab('B', 7), tab('C', 7), tab('D'), tab('E', 3)],
  groups: [group(3, 'Late'), group(7, 'Notes')],
}

test('a preset keeps the order of its tabs and groups', () => {
  const s = new PresetStore(openDb(':memory:'))
  s.create('School', SCHOOL)
  s.create('Empty')
  expect(s.all().map((p) => p.name)).toEqual(['School', 'Empty'])
  expect(look(s, 1)).toBe('A Notes[B C] D Late[E]')

  const notes = s.get(1)?.groups.find((g) => g.name === 'Notes')?.id ?? -1
  s.placeGroup(1, notes, null)
  expect(look(s, 1)).toBe('A D Late[E] Notes[B C]')
  s.placeTab(1, idOf(s, 1, 'D'), idOf(s, 1, 'C'), notes)
  expect(look(s, 1)).toBe('A Late[E] Notes[B D C]')
  // A group whose last tab leaves is gone.
  s.placeTab(1, idOf(s, 1, 'E'), idOf(s, 1, 'A'), null)
  expect(look(s, 1)).toBe('E A Notes[B D C]')
  expect(s.get(1)?.groups).toHaveLength(1)
})

test('tabs and whole groups can be added at a place, and never split a group', () => {
  const s = new PresetStore(openDb(':memory:'))
  s.create('School', SCHOOL)
  const notes = s.get(1)?.groups.find((g) => g.name === 'Notes')?.id ?? -1
  s.add(1, { tabs: [tab('X', 99)], groups: [] }, idOf(s, 1, 'C'), notes)
  expect(look(s, 1)).toBe('A Notes[B X C] D Late[E]')
  // The ids of groups come from the window, and may be in use here.
  s.add(1, { tabs: [tab('Y', notes)], groups: [group(notes, 'New')] }, idOf(s, 1, 'X'))
  expect(look(s, 1)).toBe('A Notes[B X C] New[Y] D Late[E]')
})

test('tabs and presets can be renamed and removed', () => {
  const s = new PresetStore(openDb(':memory:'))
  s.create('School', { tabs: [tab('Quercus'), tab('Quercus')], groups: [] })
  const [, second] = s.get(1)?.tabs ?? []
  s.renameTab(1, second?.id ?? -1, 'Syllabus')
  s.rename(1, 'Uni')
  expect(look(s, 1)).toBe('Quercus Syllabus')
  expect(s.get(1)?.name).toBe('Uni')
  s.removeTab(1, second?.id ?? -1)
  expect(look(s, 1)).toBe('Quercus')
  s.remove(1)
  expect(s.all()).toEqual([])
})
