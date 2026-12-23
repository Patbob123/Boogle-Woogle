import { describe, expect, it, vi } from 'vitest'
import { isNewer, offeredVersion, storeIdOf } from './web-store'

vi.mock('electron', () => ({ net: {} }))
vi.mock('./crx-worker?nodeWorker', () => ({ default: () => {} }))

const ID = 'nngceckbapebfimnlniiiahkandclblb'

describe('storeIdOf', () => {
  it('finds the extension a store page is about', () => {
    const base = 'https://chromewebstore.google.com/detail'
    for (const url of [
      `${base}/bitwarden/${ID}`,
      `${base}/${ID}`,
      `${base}/bitwarden/${ID}?hl=en`,
      `${base}/bitwarden/${ID}/reviews`,
    ])
      expect(storeIdOf(url)).toBe(ID)
  })

  it('ignores every other page', () => {
    for (const url of [
      '',
      'https://chromewebstore.google.com/',
      `http://chromewebstore.google.com/detail/${ID}`,
      `https://chromewebstore.google.com.evil.test/detail/${ID}`,
      `https://evil.test/https://chromewebstore.google.com/detail/${ID}`,
      `https://chromewebstore.google.com/detail/${ID}x`,
    ])
      expect(storeIdOf(url)).toBeNull()
  })
})

describe('isNewer', () => {
  it('compares versions as numbers', () => {
    expect(isNewer('1.10', '1.9')).toBe(true)
    expect(isNewer('2', '1.9.9.9')).toBe(true)
    expect(isNewer('1.0', '1')).toBe(false)
    expect(isNewer('1.9', '1.10')).toBe(false)
  })
})

describe('offeredVersion', () => {
  it('reads the update service’s answer', () => {
    const answer = (tag: string) =>
      `<?xml version="1.0"?><gupdate><app appid="${ID}" status="ok">${tag}</app></gupdate>`
    expect(offeredVersion(answer('<updatecheck status="ok" version="2.3.4"/>'))).toBe('2.3.4')
    expect(offeredVersion(answer('<updatecheck status="noupdate"/>'))).toBeNull()
    expect(offeredVersion('oops')).toBeNull()
  })
})
