import { describe, expect, it } from 'vitest'
import { openDb } from './db'
import { FaviconStore, fetchIcon, imageType } from './favicons'

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])

describe('favicons', () => {
  it('knows images by their content', () => {
    expect(imageType(PNG)).toBe('image/png')
    expect(imageType(Buffer.from([0, 0, 1, 0, 2]))).toBe('image/x-icon')
    expect(imageType(Buffer.from('<?xml version="1.0"?>\n<svg xmlns="x"/>'))).toBe('image/svg+xml')
    expect(imageType(Buffer.from('<!doctype html><title>404</title>'))).toBeNull()
    expect(imageType(Buffer.alloc(0))).toBeNull()
  })

  it('downloads icons, and gives up on anything else', async () => {
    const answer = (body: Buffer | string, status = 200) =>
      fetchIcon('https://a.test/i', async () => new Response(body as BodyInit, { status }))
    expect(await answer(PNG)).toBe(`data:image/png;base64,${PNG.toString('base64')}`)
    expect(await answer(PNG, 404)).toBeNull()
    expect(await answer('<html>not found</html>')).toBeNull()
    expect(await answer(Buffer.concat([PNG, Buffer.alloc(200_000)]))).toBeNull()
    const fail = () => Promise.reject(new Error('offline'))
    expect(await fetchIcon('https://a.test/i', fail)).toBeNull()
    expect(await fetchIcon('file:///etc/passwd', fail)).toBeNull()
    expect(await fetchIcon('data:image/png;base64,AA', fail)).toBe('data:image/png;base64,AA')
  })

  it('remembers icons by host until they are cleared', () => {
    const store = new FaviconStore(openDb(':memory:'))
    store.set('https://a.test/page', 'A')
    store.set('https://b.test/', 'B')
    store.set('boogle://settings', 'C')
    expect(store.get('https://a.test/other')).toBe('A')
    expect(store.get('boogle://settings')).toBeNull()
    store.forget('https://a.test/x')
    expect(store.get('https://a.test/')).toBeNull()
    store.clearSince(Date.now() - 1000)
    expect(store.get('https://b.test/')).toBeNull()
  })
})
