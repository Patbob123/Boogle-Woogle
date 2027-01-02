import { release } from 'node:os'

export const isWindows = process.platform === 'win32'

/** Since 11 22H2, Windows blurs what is behind a window itself. */
export const hasBackdrop = (version: string): boolean => Number(version.split('.')[2] ?? 0) >= 22621

/** On older ones a see-through window can't be snapped or maximized properly, so it is solid there. */
export const seeThrough = !isWindows || hasBackdrop(release())
