import { expect, it } from 'vitest'
import { openDb } from './db'
import { SiteCssStore } from './site-css'

it('keeps CSS per site, and forgets it when it is emptied', () => {
  const db = openDb(':memory:')
  const store = new SiteCssStore(db)
  store.set('https://www.a.test/x', 'p { color: red }')
  store.set('boogle://settings', 'p { color: red }')
  const again = new SiteCssStore(db)
  expect(again.get('http://a.test/y')).toBe('p { color: red }')
  expect(again.get('https://b.a.test/')).toBe('')
  expect(again.get('boogle://settings')).toBe('')
  again.set('https://a.test/', ' \n')
  expect(new SiteCssStore(db).get('https://a.test/')).toBe('')
})
