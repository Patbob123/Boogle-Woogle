import { basename, extname, join } from 'node:path'
import { isWindows } from '../platform'

/** Names of devices, whatever comes after the dot. */
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i

/** A safe file name from whatever the server suggested: no directories, no control characters, never empty. */
export function safeFileName(name: string, windows = isWindows): string {
  const base = basename(name.replace(/\\/g, '/'))
  const clean = [...base]
    .map((ch) => (ch.charCodeAt(0) < 32 || '<>:"|?*'.includes(ch) ? '_' : ch))
    .join('')
    .trim()
  if (!clean || clean === '.' || clean === '..') return 'download'
  if (!windows) return clean.slice(0, 200)
  // Windows drops dots and spaces at the end, which could turn it into another kind of file.
  const kept = clean.slice(0, 200).replace(/[. ]+$/, '') || 'download'
  return RESERVED.test(kept) ? `_${kept}` : kept
}

/** `dir/name`, or `dir/name (1).ext`, `(2)`... if it already exists. Never overwrites. */
export function uniquePath(dir: string, name: string, exists: (path: string) => boolean): string {
  const file = safeFileName(name)
  const ext = extname(file)
  const stem = file.slice(0, file.length - ext.length)
  let candidate = join(dir, file)
  for (let n = 1; exists(candidate); n++) candidate = join(dir, `${stem} (${n})${ext}`)
  return candidate
}
