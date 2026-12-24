import type { WebContents } from 'electron'

/** What decides whether a tab may sleep, apart from what is in the page itself. */
export interface Drowsy {
  active: boolean
  pinned: boolean
  /** An ordinary web page that has finished loading. */
  settled: boolean
  /** Making sound, or playing while muted. */
  playing: boolean
  /** Using the camera, microphone or screen. */
  capturing: boolean
  /** Its site may show notifications, so it has to be awake to send them. */
  notifies: boolean
  devtools: boolean
  /** When it was last on screen. */
  shownAt: number
}

/** `minutes` is the setting; 0 means never. */
export function maySleep(t: Drowsy, minutes: number, now: number): boolean {
  if (!minutes || now - t.shownAt < minutes * 60_000) return false
  return (
    t.settled && !(t.active || t.pinned || t.playing || t.capturing || t.notifies || t.devtools)
  )
}

/** Runs in a frame: is there anything in it the user typed or chose and would lose? */
const UNSAVED = `(() => {
  for (const e of document.querySelectorAll('input,textarea,select,[contenteditable]')) {
    if (e.localName === 'select') {
      const o = [...e.options]
      if (o.some((x) => x.defaultSelected) && o.some((x) => x.selected !== x.defaultSelected)) return true
    } else if (e.type === 'checkbox' || e.type === 'radio') {
      if (e.checked !== e.defaultChecked) return true
    } else if (e.type === 'hidden') continue
    else if ('defaultValue' in e) {
      if (e.value !== e.defaultValue) return true
    } else if (e.isContentEditable && e.textContent.trim()) return true
  }
  return false
})()`

/** Is there unsaved input in the page? A page that can't be asked counts as having some. */
export async function hasUnsavedInput(wc: WebContents): Promise<boolean> {
  try {
    const frames = wc.mainFrame.framesInSubtree
    const found = await Promise.all(frames.map((f) => f.executeJavaScript(UNSAVED)))
    return found.some((x) => x !== false)
  } catch {
    return true
  }
}
