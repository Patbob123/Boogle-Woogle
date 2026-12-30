import { GroupColour } from '@boogle/protocol'
import { expect, it } from 'vitest'
import { splitCards } from '../../split'
import { arrange, nextColour } from './groups'

const tab = (id: string, group: number | null = null, pinned = false) => ({ id, group, pinned })
const ids = (tabs: { id: string }[]) => tabs.map((t) => t.id).join('')

it('keeps the tabs of a group together, where its first one is', () => {
  expect(ids(arrange([tab('a', 1), tab('b'), tab('c', 1), tab('d', 2), tab('e')]))).toBe('acbde')
})
it('puts pinned tabs first and takes them out of their group', () => {
  const out = arrange([tab('a', 1), tab('b', 1, true)])
  expect(ids(out)).toBe('ba')
  expect(out[0]?.group).toBeNull()
})
it('gives each new group another colour while there are any left', () => {
  const all = GroupColour.options
  const group = (id: number) => ({ id, name: '', colour: all[id] as GroupColour, collapsed: false })
  expect(nextColour(all, [])).toBe(all[0])
  expect(nextColour(all, [group(0), group(2)])).toBe(all[1])
  expect(
    nextColour(
      all,
      all.map((_, i) => group(i)),
    ),
  ).toBe(all[0])
})
it('splits the space of one card over two, with a gap', () => {
  const [a, b] = splitCards({ x: 8, y: 76, width: 1008, height: 600 }, 0.25)
  expect(a).toEqual({ x: 8, y: 76, width: 250, height: 600 })
  expect(b).toEqual({ x: 266, y: 76, width: 750, height: 600 })
})
