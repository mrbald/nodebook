import { expect, it } from 'vitest'
import { propertyHits } from './propertySearch'

it('shows the matching values as a note writes them, in title order', () => {
  const row = (title: string, matches: { text: string; plain?: true }[]): Parameters<typeof propertyHits>[1][number] =>
    ({ path: `/v/${title}.md`, title, matches: [matches], columns: [] })
  expect(propertyHits({ property: 'author' }, [
    row('Note 10', [{ text: 'Ada' }]),
    row('Note 2', [{ text: 'Ada' }, { text: 'someone', plain: true }])
  ])).toEqual([
    { path: '/v/Note 2.md', title: 'Note 2', snippet: 'author:: <mark>[[Ada]], someone</mark>' },
    { path: '/v/Note 10.md', title: 'Note 10', snippet: 'author:: <mark>[[Ada]]</mark>' }
  ])
})
