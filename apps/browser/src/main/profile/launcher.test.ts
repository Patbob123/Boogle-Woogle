import { expect, test } from 'vitest'
import { openDb } from './db'
import { LauncherStore, MAX_LAUNCHERS } from './launcher'

const titles = (l: LauncherStore) => l.all().map((x) => x.title)
const idOf = (l: LauncherStore, title: string) => l.all().find((x) => x.title === title)?.id ?? -1

test('launcher buttons keep their order and icon, and a page is only there once', () => {
  let changes = 0
  const l = new LauncherStore(openDb(':memory:'), () => changes++)
  l.add('A', 'https://a.test/', 'data:image/png,a')
  l.add('B', 'https://b.test/')
  l.add('C', 'https://c.test/')
  l.add('A again', 'https://a.test/')
  expect(titles(l)).toEqual(['A', 'B', 'C'])
  expect(l.all()[0]?.icon).toBe('data:image/png,a')
  l.place(idOf(l, 'C'), idOf(l, 'A'))
  expect(titles(l)).toEqual(['C', 'A', 'B'])
  l.place(idOf(l, 'C'), null)
  expect(titles(l)).toEqual(['A', 'B', 'C'])
  l.remove(idOf(l, 'B'))
  expect(titles(l)).toEqual(['A', 'C'])
  expect(changes).toBe(6)
  l.add('D', 'https://d.test/', null, idOf(l, 'C'))
  expect(titles(l)).toEqual(['A', 'D', 'C'])
  expect(changes).toBe(7)
})

test('there is a limit to them', () => {
  const l = new LauncherStore(openDb(':memory:'))
  for (let i = 0; i < MAX_LAUNCHERS + 3; i++) l.add(`${i}`, `https://${i}.test/`)
  expect(l.all()).toHaveLength(MAX_LAUNCHERS)
})
