import { describe, expect, it } from 'vitest'
import { targetResolver } from './resolveTarget'

const PATHS = ['/v/Ada.md', '/v/a/Twin.md', '/v/b/Twin.md', '/v/b/Other.md']

describe('targetResolver with aliases', () => {
  const resolve = targetResolver(PATHS, [
    { alias: 'Countess', path: '/v/Ada.md' },
    { alias: 'Ada', path: '/v/b/Other.md' },
    { alias: 'Shared', path: '/v/b/Other.md' },
    { alias: 'Shared', path: '/v/Ada.md' },
    { alias: 'Shared', path: '/v/Ada.md' },
    { alias: 'Gone', path: '/v/Deleted.md' }
  ])

  it('follows an alias to its note', () => {
    expect(resolve('Countess', '/v/x.md')).toEqual({ id: '/v/Ada.md', key: 'Countess', ambiguous: false })
  })

  it('lets a real note name win, without calling it ambiguous', () => {
    expect(resolve('Ada', '/v/b/x.md')).toEqual({ id: '/v/Ada.md', key: 'Ada', ambiguous: false })
  })

  it('treats an alias two notes claim like a file name two notes share', () => {
    expect(resolve('Shared', '/v/x.md')).toEqual({ id: '/v/Ada.md', key: 'Shared', ambiguous: true, sharedAlias: true })
    expect(resolve('Shared', '/v/b/x.md')).toEqual({ id: '/v/b/Other.md', key: 'Shared', ambiguous: true, sharedAlias: true })
    expect(resolve('Twin', '/v/b/x.md')).toEqual({ id: '/v/b/Twin.md', key: 'Twin', ambiguous: true })
  })

  it('matches case and ignores aliases of unknown files', () => {
    expect(resolve('countess', '/v/x.md').id).toBe('ghost:countess')
    expect(resolve('Gone', '/v/x.md').id).toBe('ghost:Gone')
  })

  it('leaves links alone when there are no aliases', () => {
    const bare = targetResolver(PATHS)
    for (const target of ['Ada', 'Twin', 'b/Twin', './Ada.md', 'Missing']) {
      expect(resolve(target, '/v/b/x.md')).toEqual(bare(target, '/v/b/x.md'))
    }
    expect(bare('Countess', '/v/x.md').id).toBe('ghost:Countess')
  })
})
