import { describe, expect, it } from 'vitest'
import { parseLaunch } from './launch'

describe('parseLaunch', () => {
  it('finds web pages between switches', () => {
    expect(
      parseLaunch([
        'boogle',
        '--ozone-platform-hint=auto',
        'https://a.example',
        'http://b.example/x?y=1',
      ]),
    ).toEqual({ urls: ['https://a.example/', 'http://b.example/x?y=1'], private: false })
  })
  it('ignores everything that is not a web page', () => {
    const argv = [
      'boogle',
      '.',
      'file:///etc/passwd',
      'javascript:alert(1)',
      'boogle://settings',
      '--x=https://a.example',
    ]
    expect(parseLaunch(argv).urls).toEqual([])
  })
  it('never opens the program itself', () => {
    expect(parseLaunch(['https://a.example']).urls).toEqual([])
  })
  it('knows the private window switch', () => {
    expect(parseLaunch(['boogle', '--private-window']).private).toBe(true)
  })
})
