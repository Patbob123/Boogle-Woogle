import { basename, extname, join } from 'node:path'

/** A safe file name from whatever the server suggested: no directories, no control characters, never empty. */
export function safeFileName(name: string): string {
  const base = basename(name.replace(/\\/g, '/'))
  const clean = [...base]
    .map((ch) => (ch.charCodeAt(0) < 32 || '<>:"|?*'.includes(ch) ? '_' : ch))
    .join('')
    .trim()
  return clean && clean !== '.' && clean !== '..' ? clean.slice(0, 200) : 'download'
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
