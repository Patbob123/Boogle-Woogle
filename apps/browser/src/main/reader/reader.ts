import { randomUUID } from 'node:crypto'
import readability from '@mozilla/readability/Readability.js?raw'
import probe from '@mozilla/readability/Readability-readerable.js?raw'
import type { WebContents } from 'electron'
import { z } from 'zod'
import { isLoadable } from '../url'
import extract from './extract.js?raw'

/** Any world of our own will do; low numbers are Electron's, and those from 2^20 belong to extensions. */
const WORLD = 1001
const MAX_ARTICLES = 30

export const Article = z.object({
  title: z.string().max(2000),
  byline: z.string().max(2000),
  site: z.string().max(500),
  lang: z.string().max(50),
  dir: z.string().max(10),
  words: z.number(),
  content: z.string().min(1).max(5_000_000),
})
export type Article = z.infer<typeof Article>

const run = (wc: WebContents, code: string): Promise<unknown> =>
  wc.executeJavaScriptInIsolatedWorld(WORLD, [{ code }])

/** Does the page look like an article? A quick look at its paragraphs. */
export async function looksReadable(wc: WebContents): Promise<boolean> {
  if (!isLoadable(wc.getURL())) return false
  return (await run(wc, `(() => {${probe}\nreturn isProbablyReaderable(document)})()`)) === true
}

/** Take the article out of the page. What comes back is still a website's: check it like any input. */
export async function readArticle(wc: WebContents): Promise<Article | null> {
  const found = await run(wc, `(() => {${readability}\n${extract}\nreturn readArticle()})()`)
  return Article.safeParse(found).data ?? null
}

/** Articles being read, in memory only. The random ID keeps websites from guessing their addresses. */
export class ArticleStore {
  private readonly items = new Map<string, Article>()

  /** Returns the address of the reader page. It carries the original's, for the address bar. */
  add(article: Article, source: string): string {
    const id = randomUUID()
    this.items.set(id, article)
    const oldest = this.items.keys().next().value
    if (this.items.size > MAX_ARTICLES && oldest) this.items.delete(oldest)
    return `boogle://reader/${id}?${new URLSearchParams({ url: source })}`
  }

  clear(): void {
    this.items.clear()
  }

  get(readerUrl: string): Article | null {
    return this.items.get(new URL(readerUrl).pathname.slice(1)) ?? null
  }
}
