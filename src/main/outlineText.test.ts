import { describe, expect, it } from 'vitest'
import type { OutlineLink } from '../shared/types'
import { addToOutline, outlineTargets } from './outlineText'

/** Notes are named by their link text here, except names in `unreachable`. */
function add(content: string, notes: [string, string | null][], links: OutlineLink[] = [], unreachable: string[] = []) {
  return addToOutline(content, {
    notes: notes.map(([path, parent]) => ({ path, parent })),
    links,
    title: 'Plan',
    note: (target) => target.startsWith('ghost') ? undefined : target,
    link: (path) => unreachable.includes(path) ? undefined : path
  })
}

/** The text again without the lines that were added. */
function withoutAdded(before: string, after: string): string {
  const lines = before.split(/(?<=\n)/)
  let kept = ''
  for (const line of after.split(/(?<=\n)/)) {
    const next = lines[0]
    if (next === undefined) continue
    if (line === next || line.replace(/\r?\n$/, '') === next) {
      kept += next
      lines.shift()
    }
  }
  return kept
}

describe('adding notes to an outline', () => {
  it('starts a new outline from empty text', () => {
    expect(add('', [['A', null], ['B', 'A'], ['C', 'B'], ['D', null]], [{ from: 'D', relation: 'supports', to: 'B' }]).text)
      .toBe('# Plan\n\n- [[A]]\n  - [[B]]\n    - [[C]]\n- [[D]]\n\n## Edges\n\n- [[D]] supports [[B]]\n')
  })

  it.each([
    ['CRLF', '# Mine\r\n\r\n- [[A]] my label\r\n  - [[B]]\r\n- [[C]]\r\n',
      '# Mine\r\n\r\n- [[A]] my label\r\n  - [[B]]\r\n    - [[Y]]\r\n  - [[X]]\r\n- [[C]]\r\n'],
    ['tabs', '* [[A]]\n\t* [[B]]\n* [[C]]\n',
      '* [[A]]\n\t* [[B]]\n\t\t* [[Y]]\n\t* [[X]]\n* [[C]]\n'],
    ['four spaces', '- [[A]]\n    - [[B]]\n- [[C]]\n',
      '- [[A]]\n    - [[B]]\n        - [[Y]]\n    - [[X]]\n- [[C]]\n'],
    ['no final newline', '- [[C]]\n- [[A]]\n  - [[B]]',
      '- [[C]]\n- [[A]]\n  - [[B]]\n    - [[Y]]\n  - [[X]]'],
    ['labels, text and trailing spaces', '- Why [[A|this one]] matters  \n  more about it\n\n  - [[B#Part]] (check)\n- [[C]]\n',
      '- Why [[A|this one]] matters  \n  more about it\n\n  - [[B#Part]] (check)\n    - [[Y]]\n  - [[X]]\n- [[C]]\n'],
    ['a YAML header', '---\ntags:\n  - [[A]]\n---\n- [[A]]\n  - [[B]]\n',
      '---\ntags:\n  - [[A]]\n---\n- [[A]]\n  - [[B]]\n    - [[Y]]\n  - [[X]]\n']
  ])('keeps every byte with %s', (_name, before, after) => {
    const { text, added } = add(before, [['X', 'A'], ['Y', 'B']])
    expect(text).toBe(after)
    expect(added).toBe(2)
    expect(withoutAdded(before, text)).toBe(before)
  })

  it('puts a note whose parent is missing under a last bullet called More', () => {
    const before = '- [[A]]\n\nMy own closing words.\n'
    const once = add(before, [['X', 'gone'], ['Y', 'X'], ['Z', null]]).text
    expect(once).toBe('- [[A]]\n- More\n  - [[X]]\n    - [[Y]]\n  - [[Z]]\n\nMy own closing words.\n')
    expect(add(once, [['W', null]]).text).toBe(
      '- [[A]]\n- More\n  - [[X]]\n    - [[Y]]\n  - [[Z]]\n  - [[W]]\n\nMy own closing words.\n')
  })

  it('adds to the Edges section it finds', () => {
    const before = '- [[A]]\n\n## edges\n* [[A]] likes [[B]]\n\n## Notes\n- [[B]]\n'
    const { text } = add(before, [['X', 'A']], [
      { from: 'X', relation: 'supports', to: 'B' }, { from: 'A', relation: 'links to', to: 'B' }
    ])
    expect(text).toBe('- [[A]]\n  - [[X]]\n\n## edges\n* [[A]] likes [[B]]\n* [[X]] supports [[B]]\n\n## Notes\n- [[B]]\n')
    expect(withoutAdded(before, text)).toBe(before)
  })

  it('takes a first `#` heading above every item for the title, even one that says Edges', () => {
    const { text } = addToOutline('', {
      title: 'Edges', notes: [{ path: 'A', parent: null }], links: [], note: (target) => target, link: (path) => path
    })
    expect(text).toBe('# Edges\n\n- [[A]]\n')
    expect(outlineTargets(text)).toEqual(['A'])
    expect(outlineTargets('# Mine\n\n# Edges\n- [[A]] likes [[B]]\n')).toEqual([])
    expect(outlineTargets('- [[A]]\n\n# Edges\n- [[A]] likes [[B]]\n')).toEqual(['A'])
    expect(outlineTargets('## Edges\n- [[A]] likes [[B]]\n')).toEqual([])
  })

  it('writes at most 20 relationships, only between notes that are there', () => {
    const notes = Array.from({ length: 30 }, (_, i): [string, null] => [`N${i}`, null])
    const links = notes.slice(1).map(([to]) => ({ from: 'N0', relation: 'supports', to }))
    const { text } = add('', notes, [{ from: 'N1', relation: 'supports', to: 'unticked' }, ...links])
    expect(text.match(/supports/g)).toHaveLength(20)
    expect(text).not.toContain('unticked')
    expect(text).toContain('[[N0]] supports [[N20]]')
  })

  it('changes nothing when the outline has every note, or no link reaches one', () => {
    const before = '- [[A]]\n  - [[B]]'
    expect(add(before, [['A', null], ['B', 'A']])).toEqual({ text: before, added: 0, skipped: [] })
    expect(add(before, [['X', 'A']], [], ['X'])).toEqual({ text: before, added: 0, skipped: ['X'] })
  })

  it('reads the notes in the tree, not those in Edges', () => {
    expect(outlineTargets('- [[A|a]] and [[B#x]]\n\ttext [[no]]\n\n## Edges\n- [[C]] x [[D]]\n## Rest\r\n- [[E]]\r\n'))
      .toEqual(['A', 'B', 'E'])
  })
})
