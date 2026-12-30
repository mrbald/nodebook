import { describe, expect, it } from 'vitest'
import { startsHeader } from '../../shared/markdown/noteHeader'
import { headerProperties } from './yamlHeader'

const read = (...lines: string[]): [string, string][] => headerProperties(lines.join('\n'))

describe('headerProperties', () => {
  it.each([
    ['plain', 'status: in progress', 'in progress'],
    ['number', 'year: 1843', '1843'],
    ['date and time', 'created: 2026-01-02T10:30', '2026-01-02T10:30'],
    ['URL', 'site: https://example.org/a#b', 'https://example.org/a#b'],
    ['trailing comment', 'status: draft # for now', 'draft'],
    ['double quoted', 'status: "a: \\"b\\" # c" # note', 'a: "b" # c'],
    ['single quoted', "status: 'it''s: fine'", "it's: fine"],
    ['quoted link', 'author: "[[Ada|A.]]"', '[[Ada|A.]]'],
    ['bare link', 'author: [[Ada#Life]]', '[[Ada#Life]]']
  ])('reads a %s value', (_name, line, value) => {
    expect(read(line)).toEqual([[line.split(':')[0], value]])
  })

  it('reads one-line lists', () => {
    expect(read('a: [x, "y, z", \'w\', [[N]], "[[M]]", #t] # c')).toEqual(
      ['x', 'y, z', 'w', '[[N]]', '[[M]]', '#t'].map((value) => ['a', value])
    )
    expect(read('a: []', 'b: [ ]', 'c: [x,]')).toEqual([['c', 'x']])
  })

  it('reads item lists, indented or not', () => {
    expect(read('a:', '  - x', '  - "[[N]]"', '', 'b: # comment', '- y', '# comment', '- z')).toEqual([
      ['a', 'x'], ['a', '[[N]]'], ['b', 'y'], ['b', 'z']
    ])
  })

  it('reads keys with spaces, quotes and other alphabets', () => {
    expect(read('date created: x', '"my:key": y', 'Автор: z')).toEqual([
      ['date created', 'x'], ['my:key', 'y'], ['Автор', 'z']
    ])
  })

  it('gives nothing for an empty value', () => {
    expect(read('a:', 'b: ""', 'c: ~', 'd: null', 'e: # note', 'f:', '  -', 'g: 0')).toEqual([['g', '0']])
  })

  it.each([
    ['nested map', ['bad:', '  inner: x']],
    ['list of maps', ['bad:', '  - name: x', '    age: 3']],
    ['nested list', ['bad:', '  - - x']],
    ['block text', ['bad: |', '  - x', '  key: y']],
    ['text over two lines', ['bad: one', '  two']],
    ['list over two lines', ['bad: [x,', '  y]']],
    ['inline map', ['bad: {x: y}']],
    ['nested one-line list', ['bad: [x, [y]]']],
    ['unclosed list', ['bad: [x, y']],
    ['text after a list', ['bad: [x] y']],
    ['unclosed quote', ['bad: "x']],
    ['bad escape', ['bad: "\\q"']],
    ['anchor', ['bad: &a x']],
    ['alias', ['bad: *a']],
    ['second colon', ['bad: x: y']],
    ['broken line and what it owns', ['no colon here', '  - x']],
    ['tab-indented junk', ['bad: x', '\t???']]
  ])('skips a %s and still reads the rest', (_name, lines) => {
    expect(read('before: 1', ...lines, 'after: 2')).toEqual([['before', '1'], ['after', '2']])
  })

  it('reads a key with a colon inside', () => {
    expect(read('dc:title: Draft', '"dc:date": 2024', 'a: http://x')).toEqual([['dc:title', 'Draft'], ['dc:date', '2024'], ['a', 'http://x']])
  })

  it('is not a header when it does not open with a key', () => {
    expect(read('', '# Title', '', 'status: open')).toEqual([])
    expect(read('Just prose', 'status: open')).toEqual([])
    expect(read('')).toEqual([])
  })

  it('stays fast on a long hostile line', () => {
    const start = performance.now()
    for (const line of [`a: [${' '.repeat(50_000)}x`, `a: "${'\\'.repeat(50_001)}`, `${' x'.repeat(50_000)}`,
      `a: [${'"'.repeat(50_001)}`, `a: ${'# '.repeat(50_000)}`, `a:${' '.repeat(50_000)}`]) {
      headerProperties(`k: v\n${line}`)
    }
    for (const line of [`A${' '.repeat(50_000)}B`, `A${' :x'.repeat(50_000)}`, `"a"${' '.repeat(50_000)}B`]) {
      expect(headerProperties(line)).toEqual([])
      expect(startsHeader(`---\n${line}\n---\n`)).toBe(false)
    }
    expect(performance.now() - start).toBeLessThan(1000)
  })
})
