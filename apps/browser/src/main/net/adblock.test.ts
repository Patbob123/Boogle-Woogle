import { existsSync, mkdtempSync, rmSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createContext, runInContext } from 'node:vm'
import { FiltersEngine } from '@ghostery/adblocker'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDb } from '../profile/db'
import { Adblock, AdblockStore } from './adblock'
import { EXTRA_RULES } from './adblock-extra'

const LIST =
  '||tracker.test^$third-party\nnews.test##.house-ad\n##.sponsored\n@@||tracker.test/ok.js'
const PAGE = 'https://www.news.test/story'
const compile = async (list = LIST) => FiltersEngine.parse(list).serialize()

let dir: string
let file: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'boogle-adblock-'))
  file = join(dir, 'adblock.bin')
})
afterEach(() => {
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

describe('Adblock', () => {
  it('lets everything through until it has lists', () => {
    const a = new Adblock(file, () => compile())
    expect(a.ready).toBe(false)
    expect(a.check('https://tracker.test/t.js', 'script', PAGE)).toEqual({ block: false })
    expect(a.forPage(PAGE)).toEqual({ css: '', scripts: [] })
  })

  it('blocks by list, honouring exceptions and first-party requests', async () => {
    const a = new Adblock(file, () => compile())
    await a.refresh()
    const blocked = (url: string, from = PAGE) => a.check(url, 'script', from).block
    expect(blocked('https://tracker.test/t.js')).toBe(true)
    expect(blocked('https://tracker.test/ok.js')).toBe(false)
    expect(blocked('https://tracker.test/t.js', 'https://tracker.test/')).toBe(false)
    expect(blocked('https://news.test/app.js')).toBe(false)
  })

  it('hides site-specific and generic elements, and survives nonsense from the page', async () => {
    const a = new Adblock(file, () => compile())
    await a.refresh()
    expect(a.forPage(PAGE).css).toContain('.house-ad')
    expect(a.forPage('https://other.test/').css).not.toContain('.house-ad')
    expect(a.forContent(PAGE, { classes: ['sponsored'] }).css).toContain('.sponsored')
    expect(a.forContent(PAGE, { classes: ['plain'] }).css).toBe('')
    for (const junk of [null, 'x', { classes: 'sponsored' }, { ids: [1, {}, null] }])
      expect(a.forContent(PAGE, junk).css).toBe('')
  })

  it('keeps scripts that share helper names apart, and out of the global scope', async () => {
    const scriptlet = (name: string) => ({
      name: `${name}.js`,
      aliases: [],
      body: `function ${name}() { class Helper {}; globalThis.ran = [...(globalThis.ran ?? []), '${name}'] }`,
      dependencies: ['helper.fn'],
      executionWorld: 'MAIN',
      requiresTrust: false,
    })
    const helper = { ...scriptlet('helper'), name: 'helper.fn', body: 'class Shared {}' }
    const engine = FiltersEngine.parse('news.test##+js(one)\nnews.test##+js(two)')
    const resources = {
      scriptlets: [scriptlet('one'), scriptlet('two'), { ...helper, dependencies: [] }],
      redirects: [],
    }
    engine.updateResources(JSON.stringify(resources), 'test')
    const a = new Adblock(file, async () => engine.serialize())
    await a.refresh()
    const { scripts } = a.forPage(PAGE)
    expect(scripts).toHaveLength(2)
    const page = createContext({})
    for (const s of scripts) runInContext(s, page)
    expect([...runInContext('ran', page)].sort()).toEqual(['one', 'two'])
    expect(runInContext('typeof Shared', page)).toBe('undefined')
  })

  it('saves lists for the next run and only refetches old ones', async () => {
    await new Adblock(file, () => compile()).refresh()
    const build = vi.fn(() => compile())
    const a = new Adblock(file, build)
    await a.load()
    expect(a.ready).toBe(true)
    await a.refresh()
    expect(build).not.toHaveBeenCalled()
    const old = Date.now() / 1000 - 2 * 86_400
    utimesSync(file, old, old)
    await a.refresh()
    expect(build).toHaveBeenCalledOnce()
  })

  it('uses the lists of an older boogle until it has made its own', async () => {
    const old = `${file}.old`
    await new Adblock(old, () => compile()).refresh()
    const build = vi.fn(() => compile())
    const a = new Adblock(file, build, old)
    await a.load()
    expect(a.ready).toBe(true)
    await a.refresh()
    expect(build).toHaveBeenCalledOnce()
    expect(existsSync(old)).toBe(false)
    expect(existsSync(file)).toBe(true)
  })

  it('has rules of its own for YouTube, and only there', () => {
    const engine = FiltersEngine.parse(EXTRA_RULES.join('\n'))
    const rules = engine.getFilters().cosmeticFilters
    expect(rules).toHaveLength(3)
    for (const r of rules) {
      expect(r.isScriptInject()).toBe(true)
      expect(r.parseScript()?.name).toBe('trusted-edit-inbound-object')
      expect(r.match('www.youtube.com', 'youtube.com')).toBe(true)
      expect(r.match('news.test', 'news.test')).toBe(false)
    }
  })

  it('keeps the old lists when an update fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await new Adblock(file, () => compile()).refresh()
    utimesSync(file, 1, 1)
    const a = new Adblock(file, () => Promise.reject(new Error('offline')))
    await a.load()
    await a.refresh()
    expect(a.check('https://tracker.test/t.js', 'script', PAGE).block).toBe(true)
  })
})

describe('AdblockStore', () => {
  it('is on by default and remembers exceptions per host', () => {
    const db = openDb(':memory:')
    const s = new AdblockStore(db)
    expect(s.isOn(PAGE)).toBe(true)
    s.set('https://news.test', false)
    expect(s.isOn(PAGE)).toBe(false)
    expect(s.isOn('https://other.test/')).toBe(true)
    expect(new AdblockStore(db).isOn(PAGE)).toBe(false)
    s.set(PAGE, true)
    expect(new AdblockStore(db).isOn(PAGE)).toBe(true)
  })
})
