import { insertAt, type Piece } from './drag'

/** Where in the presets something dragged from the tabs would land. */
export interface PresetTarget {
  /** null for a new preset. */
  id: number | null
  /** The row it lands in front of. */
  row: number
  /** The tab it lands in front of; null for the end. */
  before: number | null
  group: number | null
}

/** The rows of the preset that is being edited, as they are on screen. */
export function measureRows(list: Element): Piece[] {
  const number = (text?: string) => (text ? Number(text) : null)
  return [...list.querySelectorAll<HTMLElement>('[data-row]')].map((e) => {
    const { top, bottom } = e.getBoundingClientRect()
    return { tab: number(e.dataset.row), group: number(e.dataset.in), start: top, end: bottom }
  })
}

/** The tab a piece stands for: a group's label is in front of its first tab. */
export const tabOf = (next: Piece | null | undefined, pieces: Piece[]): number | null =>
  next
    ? (next.tab ?? pieces.find((p) => p.tab !== null && p.group === next.group)?.tab ?? null)
    : null

export function presetAt(x: number, y: number): PresetTarget | null {
  const at = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-preset]')
  if (!at) return null
  const rows = measureRows(at)
  const { row, group } = insertAt(rows, y)
  const { preset } = at.dataset
  return { id: preset ? Number(preset) : null, row, before: tabOf(rows[row], rows), group }
}
