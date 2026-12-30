import type { Backdrop, WindowLayout } from '@boogle/protocol'

interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** The picture is this much smaller than the window; blurred, nobody can tell. */
const SCALE = 1 / 4

const load = async (src: string) => {
  const image = new Image()
  image.src = src
  await image.decode()
  return image
}

/** Draws what the window shows now, blurred. The bars around the pages are just their colour. */
async function draw(
  pages: { rect: Rect; image: string }[],
  { width, height }: { width: number; height: number },
  blur: number,
): Promise<string> {
  const images = await Promise.all(pages.map((p) => load(p.image)))
  const css = getComputedStyle(document.documentElement)
  const canvas = () => {
    const c = document.createElement('canvas')
    c.width = Math.ceil(width * SCALE)
    c.height = Math.ceil(height * SCALE)
    const context = c.getContext('2d') as CanvasRenderingContext2D
    context.fillStyle = css.getPropertyValue('--tint-base')
    context.fillRect(0, 0, c.width, c.height)
    return { c, context }
  }
  const sharp = canvas()
  images.forEach((image, i) => {
    const { x, y, width, height } = (pages[i] as { rect: Rect }).rect
    sharp.context.drawImage(image, x * SCALE, y * SCALE, width * SCALE, height * SCALE)
  })
  const soft = canvas()
  soft.context.filter = `blur(${blur * SCALE}px) saturate(1.5)`
  soft.context.drawImage(sharp.c, 0, 0)
  // Whatever the page looks like, the text on top has to stay readable.
  soft.context.filter = 'none'
  soft.context.globalAlpha = 0.25
  soft.context.fillStyle = css.getPropertyValue('--tint-solid')
  soft.context.fillRect(0, 0, soft.c.width, soft.c.height)
  return soft.c.toDataURL()
}

let latest = 0

/**
 * Pages are drawn by other processes, where `backdrop-filter` can't reach. So popovers get a blurred
 * picture of the window for a background. Without one (yet) they are solid.
 */
export async function takeFrost(
  cards: { rect: Rect; id: number | undefined }[],
  size: { width: number; height: number },
  layout: Pick<WindowLayout, 'menuOpacity' | 'menuBlur'>,
): Promise<void> {
  const turn = ++latest
  const shots: Backdrop[] = await window.boogle.getBackdrop().catch(() => [])
  const pages = cards.flatMap(({ rect, id }) => {
    const image = shots.find((s) => s.id === id)?.image
    return image ? [{ rect, image }] : []
  })
  const picture = await draw(pages, size, layout.menuBlur).catch(() => null)
  if (turn !== latest || !picture) return
  const { style } = document.documentElement
  style.setProperty('--frost', `url(${picture})`)
  style.setProperty(
    '--frost-tint',
    `color-mix(in srgb, var(--tint-solid) ${layout.menuOpacity}%, transparent)`,
  )
}

export function dropFrost(): void {
  latest++
  document.documentElement.style.removeProperty('--frost')
}

/** For a popover: shows the part of the picture that is behind it. */
export function frost(node: HTMLElement) {
  node.style.backgroundImage = 'linear-gradient(var(--frost-tint), var(--frost-tint)), var(--frost)'
  node.style.backgroundRepeat = 'no-repeat'
  node.style.backgroundOrigin = 'border-box'
  const place = () => {
    let x = 0
    let y = 0
    for (let at: Element | null = node; at instanceof HTMLElement; at = at.offsetParent) {
      // Offsets leave out transforms, and some popovers are centred with one.
      const moved = new DOMMatrix(getComputedStyle(at).transform)
      x += at.offsetLeft + moved.e
      y += at.offsetTop + moved.f
    }
    node.style.backgroundPosition = `0 0, ${-x}px ${-y}px`
    node.style.backgroundSize = 'auto, 100vw 100vh'
  }
  place()
  const observer = new ResizeObserver(place)
  observer.observe(node)
  observer.observe(document.documentElement)
  return { destroy: () => observer.disconnect() }
}
