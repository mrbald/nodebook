import { expect, it } from 'vitest'
import { orderedVaultPaths } from './vaultReadingOrder'

const edge = (source_file: string, object: string, relation = 'links_to') => ({
  source_file, subject: 'note', relation, object
})

it('reads uniquely linked notes together across folders, then covers disconnected notes', () => {
  const a = '/v/A.md', b = '/v/B.md', c = '/v/C.md'
  const east = '/v/east/Rule.md', west = '/v/west/Rule.md'
  const paths = [west, east, c, b, a]
  const links = [edge(west, 'A'), edge(a, 'Rule'), edge(a, 'C', 'author'), edge(a, 'Missing')]
  expect(orderedVaultPaths(paths, links)).toEqual([a, west, b, c, east])
  expect(orderedVaultPaths(paths.reverse(), links.reverse())).toEqual([a, west, b, c, east])
})
