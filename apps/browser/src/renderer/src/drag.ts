/** Where things go while a tab or a group is dragged along the row. Plain numbers, so it can be tested. */

/** A tab, or the label in front of a group (`tab` is null). Pieces are in the order they are on screen. */
export interface Piece {
  tab: number | null
  group: number | null
  start: number
  end: number
}

export interface Plan {
  /** How far each piece makes way, in the order of the pieces. */
  shift: number[]
  /** What it lands in front of; null for the end. */
  next: Piece | null
  /** The group it lands in. */
  group: number | null
}

/** Overlapping a group by this much is touching it. */
const TOUCH = 8
/** A tab has to get this far away from its own group to leave it. */
const LEAVE = 24

/** Others make way once the dragged thing has covered half of them. */
function makeWay(all: { start: number; end: number }[], from: number, to: number, delta: number) {
  const first = all[from]
  const last = all[to]
  if (!first || !last) return { shift: all.map(() => 0), left: [], right: [], start: 0, end: 0 }
  const start = first.start + delta
  const end = last.end + delta
  const size = last.end - first.start
  const left: number[] = []
  const right: number[] = []
  const shift = all.map((p, i) => {
    if (i >= from && i <= to) return delta
    const middle = (p.start + p.end) / 2
    const isLeft = i < from ? middle <= start : middle < end
    ;(isLeft ? left : right).push(i)
    if (i < from) return isLeft ? 0 : size
    return isLeft ? -size : 0
  })
  return { shift, left, right, start, end }
}

export function planTab(pieces: Piece[], id: number, delta: number): Plan {
  const at = pieces.findIndex((p) => p.tab === id)
  const { shift, left, right, start, end } = makeWay(pieces, at, at, delta)
  const own = pieces[at]?.group ?? null
  const prev = pieces[left.at(-1) ?? -1]
  const next = pieces[right[0] ?? -1] ?? null
  const prevEnd = (prev?.end ?? 0) + (shift[left.at(-1) ?? -1] ?? 0)
  const nextStart = (next?.start ?? 0) + (shift[right[0] ?? -1] ?? 0)
  let group: number | null = null
  if (prev && prev.group !== null) {
    const inside = next !== null && next.tab !== null && next.group === prev.group
    if (inside || start < prevEnd + (prev.group === own ? LEAVE : -TOUCH)) group = prev.group
  }
  if (group === null && next?.tab === null && end > nextStart + TOUCH) group = next.group
  return { shift, next, group }
}

/** A whole group moves as one, and never lands inside another. */
export function planGroup(pieces: Piece[], group: number, delta: number): Plan {
  const blocks: { start: number; end: number; group: number | null; pieces: number[] }[] = []
  pieces.forEach((p, i) => {
    const last = blocks.at(-1)
    if (last && p.group !== null && last.group === p.group) {
      last.end = p.end
      last.pieces.push(i)
    } else blocks.push({ start: p.start, end: p.end, group: p.group, pieces: [i] })
  })
  const at = blocks.findIndex((b) => b.group === group)
  const { shift, right } = makeWay(blocks, at, at, delta)
  const next = pieces[blocks[right[0] ?? -1]?.pieces[0] ?? -1] ?? null
  return { shift: blocks.flatMap((b, i) => b.pieces.map(() => shift[i] ?? 0)), next, group }
}

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** Pinned tabs can be in several rows, so they swap places by whichever is nearest. */
export function planTiles(
  boxes: Box[],
  at: number,
  dx: number,
  dy: number,
): { to: number; shift: { x: number; y: number }[] } {
  const me = boxes[at]
  if (!me) return { to: at, shift: boxes.map(() => ({ x: 0, y: 0 })) }
  const far = (b: Box) => Math.hypot(b.x - me.x - dx, b.y - me.y - dy)
  let to = at
  boxes.forEach((b, i) => {
    if (far(b) < far(boxes[to] as Box)) to = i
  })
  const shift = boxes.map((b, i) => {
    if (i === at) return { x: dx, y: dy }
    const step = i > at && i <= to ? -1 : i < at && i >= to ? 1 : 0
    const slot = boxes[i + step] as Box
    return { x: slot.x - b.x, y: slot.y - b.y }
  })
  return { to, shift }
}

/** Where something from elsewhere lands between rows that stay put, and in which group. */
export function insertAt(pieces: Piece[], y: number): { row: number; group: number | null } {
  const found = pieces.findIndex((p) => (p.start + p.end) / 2 > y)
  const row = found < 0 ? pieces.length : found
  const prev = pieces[row - 1]
  const next = pieces[row]
  if (!prev || prev.group === null) return { row, group: null }
  const inside = next !== undefined && next.tab !== null && next.group === prev.group
  return { row, group: inside || y < prev.end ? prev.group : null }
}
