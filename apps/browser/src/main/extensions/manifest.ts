import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { type ManifestSummary, summarizeManifest, translatedName } from './describe'

/** What the extension in this folder says about itself, with its name in the default language. */
export async function readManifest(folder: string): Promise<ManifestSummary | null> {
  try {
    const json = (await readFile(join(folder, 'manifest.json'), 'utf8')).replace(/^\uFEFF/, '')
    const summary = summarizeManifest(json)
    const name = summary && translatedName(json)
    if (!name) return summary
    const messages = JSON.parse(await readFile(join(folder, name.file), 'utf8')) as Record<
      string,
      { message?: unknown }
    >
    const hit = Object.entries(messages).find(([k]) => k.toLowerCase() === name.key)?.[1].message
    return typeof hit === 'string' ? { ...summary, name: hit } : summary
  } catch {
    return null
  }
}
