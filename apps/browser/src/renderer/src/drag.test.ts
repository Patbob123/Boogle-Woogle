import { describe, expect, it } from 'vitest'
import { insertAt, type Piece, planGroup, planTab, planTiles } from './drag'

/** Pieces of 100, labels of 30. `[1, 'g7', 2.7]` is tab 1, the label of group 7, and tab 2 in it. */
function row(...items: (number | string)[]): Piece[] {
  let at = 0
  return items.map((x) => {
    const label = typeof x === 'string' && x.startsWith('g')
    const [tab, group] = String(x).replace('g', '').split('.').map(Number)
    const start = at
    at += label ? 30 : 100
    return label
      ? { tab: null, group: tab as number, start, end: at }
      : { tab: tab as number, group: group ?? null, start, end: at }
  })
}
const landing = (p: ReturnType<typeof planTab>) => [p.next?.tab ?? null, p.group]

describe('dragging a tab', () => {
  it('makes the others move over once half of them is covered', () => {
    const tabs = row(1, 2, 3)
    expect(planTab(tabs, 1, 40)).toMatchObject({ shift: [40, 0, 0], next: tabs[1] })
    expect(planTab(tabs, 1, 60)).toMatchObject({ shift: [60, -100, 0], next: tabs[2] })
    expect(planTab(tabs, 1, 200)).toMatchObject({ shift: [200, -100, -100], next: null })
    expect(planTab(tabs, 3, -160)).toMatchObject({ shift: [0 + 100, 100, -160], next: tabs[0] })
  })
  it('joins a group when it touches it, from either side', () => {
    const tabs = row(1, 'g7', 2.7, 3.7, 4)
    // Next to it is not in it.
    expect(planTab(tabs, 1, 5).group).toBeNull()
    expect(planTab(tabs, 4, -5).group).toBeNull()
    expect(planTab(tabs, 1, 12).group).toBe(7)
    expect(landing(planTab(tabs, 4, -12))).toEqual([null, 7])
    // Between its tabs.
    expect(landing(planTab(tabs, 4, -60))).toEqual([3, 7])
    // Past it is out again.
    expect(planTab(tabs, 1, 330).group).toBeNull()
  })
  it('joins a folded group by its label', () => {
    const tabs = row(1, 'g7', 2)
    expect(planTab(tabs, 2, -10).group).toBe(7)
    expect(planTab(tabs, 1, 10).group).toBe(7)
    expect(planTab(tabs, 2, 0).group).toBeNull()
  })
  it('leaves its own group only with some effort', () => {
    const tabs = row('g7', 1.7, 2.7, 3)
    expect(planTab(tabs, 2, 10).group).toBe(7)
    expect(landing(planTab(tabs, 2, 40))).toEqual([3, null])
    expect(planTab(row('g7', 1.7), 1, 10).group).toBe(7)
    expect(planTab(row('g7', 1.7), 1, 40).group).toBeNull()
  })
})

describe('dragging a group', () => {
  it('moves as one, and around other groups', () => {
    const tabs = row('g7', 1.7, 2, 'g8', 3.8, 4)
    expect(planGroup(tabs, 7, 10)).toMatchObject({ shift: [10, 10, 0, 0, 0, 0], next: tabs[2] })
    expect(planGroup(tabs, 7, 60)).toMatchObject({ next: tabs[3] })
    expect(planGroup(tabs, 7, 170)).toMatchObject({
      shift: [170, 170, -130, -130, -130, 0],
      next: tabs[5],
    })
    expect(planGroup(tabs, 8, -300).next).toBe(tabs[0])
  })
})

it('pinned tabs swap places in rows', () => {
  const at = (x: number, y: number) => ({ x, y, width: 40, height: 40 })
  const boxes = [at(0, 0), at(40, 0), at(0, 40)]
  expect(planTiles(boxes, 0, 5, 5).to).toBe(0)
  expect(planTiles(boxes, 0, 2, 38)).toEqual({
    to: 2,
    shift: [
      { x: 2, y: 38 },
      { x: -40, y: 0 },
      { x: 40, y: -40 },
    ],
  })
})

it('a tab from elsewhere lands between rows, in a group when it is over one', () => {
  // A, a group's label with B and C, D; each 10 high.
  const rows = [
    [1, null],
    [null, 5],
    [2, 5],
    [3, 5],
    [4, null],
  ].map(([tab, group], i) => ({
    tab: tab ?? null,
    group: group ?? null,
    start: i * 10,
    end: i * 10 + 10,
  }))
  expect(insertAt(rows, 2)).toEqual({ row: 0, group: null })
  // Above the label is outside, below it inside.
  expect(insertAt(rows, 12)).toEqual({ row: 1, group: null })
  expect(insertAt(rows, 18)).toEqual({ row: 2, group: 5 })
  expect(insertAt(rows, 27)).toEqual({ row: 3, group: 5 })
  // The lower half of its last tab still counts.
  expect(insertAt(rows, 38)).toEqual({ row: 4, group: 5 })
  expect(insertAt(rows, 42)).toEqual({ row: 4, group: null })
  expect(insertAt(rows, 500)).toEqual({ row: 5, group: null })
  expect(insertAt([], 5)).toEqual({ row: 0, group: null })
})
