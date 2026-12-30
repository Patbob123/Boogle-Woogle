/** Split view's geometry, used by main (where the pages go) and the chrome UI (what it draws around them). */
export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export const SPLIT_GAP = 8

/** Two cards next to each other in the space of one. `ratio` is the left one's share. */
export function splitCards(card: Rect, ratio: number): [Rect, Rect] {
  const room = Math.max(0, card.width - SPLIT_GAP)
  const left = Math.round(room * ratio)
  return [
    { ...card, width: left },
    { ...card, x: card.x + left + SPLIT_GAP, width: room - left },
  ]
}
