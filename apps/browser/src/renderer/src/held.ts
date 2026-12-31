let heldAt = 0

/** The button went down. */
export function pressed(e: MouseEvent): void {
  heldAt = e.timeStamp
}

/**
 * Whether the release was missed. One move without the button isn't enough: when the page behind changes,
 * the browser makes up a move that may not know about it.
 */
export function letGo(e: MouseEvent): boolean {
  if (e.buttons & 1) heldAt = e.timeStamp
  return e.timeStamp - heldAt > 150
}
