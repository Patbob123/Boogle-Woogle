import { describe, expect, it, vi } from 'vitest'
import { openDb } from '../profile/db'
import { kindsFor, originOf, PermissionStore, PromptQueue } from './permissions'

describe('kindsFor', () => {
  it('splits media into camera and microphone', () => {
    expect(kindsFor('media', ['video', 'audio'])).toEqual(['camera', 'microphone'])
    expect(kindsFor('media', ['audio'])).toEqual(['microphone'])
  })
  it.each(['hid', 'serial', 'usb', 'midiSysex', 'openExternal', 'something-new'])(
    'does not offer %s',
    (p) => expect(kindsFor(p, [])).toBeNull(),
  )
})

it('only web origins can hold permissions', () => {
  expect(originOf('https://a.test/x?y')).toBe('https://a.test')
  expect(originOf('file:///etc')).toBeNull()
  expect(originOf('boogle://settings')).toBeNull()
})

describe('PromptQueue', () => {
  const make = () => {
    const store = new PermissionStore(openDb(':memory:'))
    return { store, q: new PromptQueue(store, vi.fn()) }
  }

  it('shows a prompt only for the tab that asked', () => {
    const { q } = make()
    void q.ask(1, 'https://a.test', ['camera'])
    expect(q.current(2)).toBeNull()
    expect(q.current(1)?.kinds).toEqual(['camera'])
  })

  it.each([
    ['allow', true, true],
    ['block', false, false],
    ['dismiss', false, undefined],
  ] as const)('%s resolves %s and remembers %s', async (answer, result, stored) => {
    const { q, store } = make()
    const p = q.ask(1, 'https://a.test', ['camera'])
    q.answer(q.current(1)?.id ?? -1, answer)
    expect(await p).toBe(result)
    expect(store.get('https://a.test', 'camera')).toBe(stored)
  })

  it('denies without remembering when the tab goes away', async () => {
    const { q, store } = make()
    const p = q.ask(1, 'https://a.test', ['camera'])
    q.drop(1)
    expect(await p).toBe(false)
    expect(store.get('https://a.test', 'camera')).toBeUndefined()
  })
})
