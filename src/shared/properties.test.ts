import { describe, expect, it } from 'vitest'
import { parseProperty } from './properties'

describe('parseProperty', () => {
  it.each([
    ['status::', { property: 'status' }],
    ['  status::  ', { property: 'status' }],
    ['status:: active', { property: 'status', value: { text: 'active', plain: true } }],
    ['date of birth::  10 Dec 1815 ', { property: 'date of birth', value: { text: '10 Dec 1815', plain: true } }],
    ['дата:: 1815', { property: 'дата', value: { text: '1815', plain: true } }],
    ['site:: https://a.org/x::y', { property: 'site', value: { text: 'https://a.org/x::y', plain: true } }],
    ['author:: [[Ada]]', { property: 'author', value: { text: 'Ada' } }],
    ['author::[[people/Ada#Life|her]]', { property: 'author', value: { text: 'people/Ada' } }],
    // Not one whole link, so it is text.
    ['author:: [[Ada]] and [[Bob]]', { property: 'author', value: { text: '[[Ada]] and [[Bob]]', plain: true } }],
    ['author:: [[Ad', { property: 'author', value: { text: '[[Ad', plain: true } }]
  ])('reads %j', (text, condition) => {
    expect(parseProperty(text)).toEqual(condition)
  })

  it('reads a long paste at once', () => {
    const start = performance.now()
    expect(parseProperty(`a${' '.repeat(200_000)}z`)).toBeNull()
    expect(performance.now() - start).toBeLessThan(200)
  })

  it.each(['', 'status', 'status: active', '::', ':: active', 'std::vector', 'fe80::1', 'https://a.org', '[[Ada]]', 'a: b:: c'])(
    'leaves %j to the words search', (text) => {
      expect(parseProperty(text)).toBeNull()
    })
})
