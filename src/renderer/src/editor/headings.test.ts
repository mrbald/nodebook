import { describe, it, expect } from 'vitest'
import { EditorState } from '@codemirror/state'
import { ensureSyntaxTree } from '@codemirror/language'
import { markdown } from '@codemirror/lang-markdown'
import { GFM } from '@lezer/markdown'
import { WikilinkExtension } from '@shared/markdown/wikilink'
import { findHeading } from '@shared/markdown/headings'
import { noteHeadings } from './headings'

function headings(doc: string) {
  const state = EditorState.create({ doc, extensions: [markdown({ extensions: [GFM, WikilinkExtension] })] })
  return noteHeadings(state, ensureSyntaxTree(state, doc.length, 5000)!)
}
const texts = (doc: string): string[] => headings(doc).map((heading) => heading.text)

describe('noteHeadings', () => {
  it('lists both heading styles with their level and place', () => {
    expect(headings('# One\n\ntext\n\nTwo\n---\n\n### Three ###\n')).toEqual([
      { level: 1, text: 'One', source: 'One', from: 0, sourceFrom: 2 },
      { level: 2, text: 'Two', source: 'Two', from: 13, sourceFrom: 13 },
      { level: 3, text: 'Three', source: 'Three', from: 22, sourceFrom: 26 }
    ])
  })

  it('shows the words of a heading without Markdown marks', () => {
    expect(texts([
      '# The **bold** and _quiet_ ~~old~~ `code`',
      '# See [the site](https://example.org "Title") and https://example.com',
      '# From [[Ada Lovelace|Ada]] to [[Babbage]]',
      '# A \\* star, [brackets] and C#',
      '# snake_case <b>x</b>'
    ].join('\n\n'))).toEqual([
      'The bold and quiet old code',
      'See the site and https://example.com',
      'From Ada to Babbage',
      'A * star, [brackets] and C#',
      'snake_case x'
    ])
  })

  it('leaves out properties, code, quotes, lists and empty headings', () => {
    expect(texts('---\n# comment\naliases: [x]\n---\n# Real\n')).toEqual(['Real'])
    expect(texts('---\r\naliases: [x]\r\n---\r\n# Real\r\n')).toEqual(['Real'])
    expect(texts('```\n# code\n```\n\n> # quoted\n\n- # item\n\n#\n\n# Real\n')).toEqual(['Real'])
  })

  it('reads a rule at the top as a rule when nothing closes it', () => {
    expect(texts('---\n\n# Real\n')).toEqual(['Real'])
    expect(texts('---\ntitle: x\n\n# Real\n')).toEqual(['Real'])
    expect(texts('---')).toEqual([])
  })

  it('reads text between two rules as text', () => {
    expect(texts('---\n\nSome words.\n\n# Real\n\n---\n')).toEqual(['Real'])
  })
})

describe('findHeading', () => {
  const list = headings('# Method\n\n## The **Big** Idea\n\n## C\n\n## C#\n\n# METHOD\n')
  const place = (target: string | number) => list.findIndex((heading) => heading === findHeading(list, target))

  it('ignores case, marks and spacing', () => {
    expect(place('the big idea')).toBe(1)
    expect(place('The  `Big` *Idea*')).toBe(1)
    expect(place('c#')).toBe(3)
  })

  it('prefers the same spelling to one that only looks alike', () => {
    const list = headings('# foo_bar\n\n# foobar\n')
    expect(findHeading(list, 'Foobar')).toBe(list[1])
    expect(findHeading(list, '**foo_bar**')).toBe(list[0])
    expect(findHeading(list, '**foobar**')).toBe(list[1])
    expect(findHeading(list, '_foobar_')).toBe(list[1])
  })

  it('takes the first match, a place in the list, or nothing', () => {
    expect(place('method')).toBe(0)
    expect(place(4)).toBe(4)
    expect(findHeading(list, 'Idea')).toBeUndefined()
  })
})
