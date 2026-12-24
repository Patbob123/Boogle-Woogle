import type { WebFrameMain } from 'electron'

/**
 * Moves a video into its floating window, or back. At a point: the video there, even under a site's own
 * controls. Otherwise the largest one, playing ones first. Returns whether there was one.
 */
export async function togglePip(
  frame: WebFrameMain,
  point?: { x: number; y: number },
): Promise<boolean> {
  const at = point ? `document.elementsFromPoint(${Number(point.x)}, ${Number(point.y)})` : '[]'
  const code = `(async () => {
    if (document.pictureInPictureElement) { await document.exitPictureInPicture(); return true }
    const area = (v) => v.clientWidth * v.clientHeight * (v.paused ? 1 : 1000)
    const video = ${at}.find((e) => e instanceof HTMLVideoElement) ??
      [...document.querySelectorAll('video')].filter((v) => v.readyState > 0).sort((a, b) => area(b) - area(a))[0]
    if (!video) return false
    await video.requestPictureInPicture()
    return true
  })()`
  try {
    return (await frame.executeJavaScript(code, true)) === true
  } catch {
    return false
  }
}
