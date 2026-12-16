import { z } from 'zod'

export const SearchEngineId = z.enum(['duckduckgo', 'google', 'brave', 'startpage', 'bing'])
export type SearchEngineId = z.infer<typeof SearchEngineId>

export const Settings = z.object({
  searchEngine: SearchEngineId.default('duckduckgo'),
  searchSuggestions: z.boolean().default(true),
  restoreSession: z.boolean().default(true),
  showBookmarksBar: z.boolean().default(false),
})
export type Settings = z.infer<typeof Settings>

/** A checkbox in an HTML form: present when ticked, absent otherwise. */
const checkbox = z
  .literal('on')
  .optional()
  .transform((v) => v === 'on')

/**
 * Forms posted by the internal boogle:// pages, discriminated by their `action` field.
 * Field values arrive as strings.
 */
export const PageAction = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('settings.save'),
    searchEngine: SearchEngineId,
    searchSuggestions: checkbox,
    restoreSession: checkbox,
    showBookmarksBar: checkbox,
  }),
  z.object({ action: z.literal('history.delete'), url: z.string().max(8192) }),
])
export type PageAction = z.infer<typeof PageAction>
