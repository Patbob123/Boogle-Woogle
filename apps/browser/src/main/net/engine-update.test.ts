import { describe, expect, it } from 'vitest'
import { isProgram } from '../downloads/risk'
import { engineState } from './engine-update'

describe('engine updates', () => {
  const tags = { latest: '46.1.0', '46-x-y': '46.1.0', '45-x-y': '45.10.0', '43-x-y': '43.9.9' }
  it('finds the newest version of the same major', () => {
    expect(engineState('45.8.3', tags)).toMatchObject({ next: '45.10.0', ended: false })
    expect(engineState('45.10.0', tags).next).toBeNull()
    expect(engineState('46.2.0', tags).next).toBeNull()
  })
  it('moves on from a major version that is no longer supported', () => {
    expect(engineState('43.9.9', tags)).toMatchObject({ next: '46.1.0', ended: true })
  })
  it('refuses answers that make no sense', () => {
    for (const bad of [null, {}, { latest: 5 }, { latest: '46.0.0-beta.1' }])
      expect(() => engineState('45.8.3', bad)).toThrow()
  })
})

describe('risky downloads', () => {
  it('knows files that run programs', () => {
    for (const f of ['a.AppImage', 'install.sh', 'x.pkg.tar.zst', 'setup.EXE', 'b.desktop'])
      expect(isProgram(f), f).toBe(true)
    for (const f of ['a.pdf', 'notes.txt', 'photo.jpg', 'x.tar.gz', 'exe', 'film.mp4'])
      expect(isProgram(f), f).toBe(false)
  })
})
