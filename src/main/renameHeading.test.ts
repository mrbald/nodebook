import { describe, expect, it } from 'vitest'
import { textHeadings, type HeadingRef } from '../shared/markdown/headings'
import type { NoteAlias } from '../shared/markdown/resolveTarget'
import { hasTwin, headingPlanner, renameHeading, type RenamedHeading } from './renameHeading'

const NOTE = '/v/Plan.md'
const ref = (content: string, index: number): HeadingRef =>
  ({ index, source: textHeadings(content.replace(/\r\n?/g, '\n'))[index].source })
const rename = (content: string, index: number, words: string, path = NOTE) =>
  renameHeading(path, content, ref(content, index), words)

const changedBy = ({ before, after, from, to }: RenamedHeading, path = NOTE) =>
  new Map([[path, { before, after, words: { from, to } }]])

/** Rename a heading of Plan.md, then plan one note that links to it. */
function links(note: string, index: number, words: string, content: string, options: {
  file?: string
  paths?: string[]
  aliases?: NoteAlias[]
} = {}) {
  const { file = '/v/Other.md', paths = [], aliases = [] } = options
  const renamed = rename(note, index, words)
  const planner = headingPlanner({ changed: changedBy(renamed), paths: [NOTE, file, ...paths], aliases })
  const { edit, broken, wrong } = planner.edit(file, file === NOTE ? renamed.content : content)
  return { after: edit?.after ?? content, links: edit?.links ?? 0, broken, wrong }
}

describe('renameHeading', () => {
  it('changes only the words, in both heading styles', () => {
    expect(rename('a\n\n##  Old words  ##  \nb\n', 0, 'New').content).toBe('a\n\n##  New  ##  \nb\n')
    expect(rename('Old\n===\n\ntext', 0, 'New').content).toBe('New\n===\n\ntext')
    expect(rename('Old\nwords\n---\n', 0, 'New').content).toBe('New\n---\n')
    expect(rename('# Old', 0, ' **New** `x` ').content).toBe('# **New** `x`')
  })

  it('keeps every line ending, also in a file that mixes them', () => {
    expect(rename('---\r\na: b\r\n---\r\nx\ny\r\n# One\r\n\n## Old\r\nz\r', 1, 'New').content)
      .toBe('---\r\na: b\r\n---\r\nx\ny\r\n# One\r\n\n## New\r\nz\r')
    expect(rename('a\r\n\r\nOld\r\n---\r\nb', 0, 'New').content).toBe('a\r\n\r\nNew\r\n---\r\nb')
  })

  it('refuses a heading that is not the one the reader chose', () => {
    expect(() => renameHeading(NOTE, '# Other', { index: 0, source: 'Old' }, 'New')).toThrow('The note changed')
    expect(() => renameHeading(NOTE, 'text', { index: 0, source: 'Old' }, 'New')).toThrow('The note changed')
  })

  it('refuses words that would not be the words of this heading', () => {
    for (const words of ['', '#', 'New #', 'a\nb', '<!-- x -->']) {
      expect(() => rename('# Old\n\n# Next\n', 0, words), words).toThrow("can't be the words")
    }
    for (const words of ['- item', '> quote', '# x', '```', '[a]: b', '1. x']) {
      expect(() => rename('Old\n---\n\n# Next\n', 0, words), words).toThrow("can't be the words")
    }
  })

  it('leaves converted documents, and the relationships of a map', () => {
    expect(() => rename('---\nkind: document\n---\n# Old\n', 0, 'New')).toThrow('converted document')
    expect(() => rename('# Map\n\n## Edges\n', 1, 'Links', '/v/A.map.md')).toThrow('relationships')
    expect(() => rename('# Map\n\n## Old\n', 1, 'edges', '/v/A.map.md')).toThrow('relationships')
    expect(rename('# Map\n\n## Old\n', 1, 'New', '/v/A.map.md').content).toBe('# Map\n\n## New\n')
    // The first heading is the title of the map, whatever it says, unless an item stands above it.
    expect(rename('# Edges\n\n- [[X]]\n', 0, 'New', '/v/A.map.md').content).toBe('# New\n\n- [[X]]\n')
    expect(() => rename('- [[X]]\n\n# Edges\n', 0, 'New', '/v/A.map.md')).toThrow('relationships')
    expect(rename('# Map\n\n## Edges\n', 1, 'Links').content).toBe('# Map\n\n## Links\n')
  })

  it('says when another heading has the same words', () => {
    expect(hasTwin(rename('# A\n\n# B\n', 0, '**b**'))).toBe(true)
    expect(hasTwin(rename('# A\n\n# B\n', 0, 'C'))).toBe(false)
  })
})

describe('headingPlanner', () => {
  const note = '# Plan\n\n## Old words\n\n## Last\n'

  it('finds links wherever a note rename does', () => {
    const before = [
      '---', 'up: "[[Plan#Old words]]"', "also: '[[Plan#old words|x]]'", '---',
      'See [[Plan#Old words]], [[ Plan # OLD **words** | plan ]] and [[Plan]].', '',
      '| a | b |', '| - | - |', '| [[Plan#Old words\\|x]] | c |', '',
      '`[[Plan#Old words]]`', '', '```', '[[Plan#Old words]]', '```', ''
    ].join('\r\n')
    const { after, links: changed } = links(note, 1, 'New "words"', before)
    expect(changed).toBe(5)
    expect(after).toBe([
      '---', 'up: "[[Plan#New \\"words\\"]]"', "also: '[[Plan#New \"words\"|x]]'", '---',
      'See [[Plan#New "words"]], [[ Plan # New "words" | plan ]] and [[Plan]].', '',
      '| a | b |', '| - | - |', '| [[Plan#New "words"\\|x]] | c |', '',
      '`[[Plan#Old words]]`', '', '```', '[[Plan#Old words]]', '```', ''
    ].join('\r\n'))
  })

  it('updates map bullets, also ones Markdown would take for code', () => {
    const map = '# Map\n\n- [[Plan#Old words]]\n\n        - [[Plan#Old words|deep]]\n'
    expect(links(note, 1, 'New', map, { file: '/v/All.map.md' }).after)
      .toBe('# Map\n\n- [[Plan#New]]\n\n        - [[Plan#New|deep]]\n')
  })

  it('updates links inside the same note, but not in the new words', () => {
    const own = '# Plan\n\n[[#Old]] [[Plan#Old]]\n\n## Old\n'
    expect(links(own, 1, 'New', '', { file: NOTE }).after).toBe('# Plan\n\n[[#New]] [[Plan#New]]\n\n## New\n')
    expect(links(own, 1, 'Not [[#Old]]', '', { file: NOTE }).after).toContain('## Not [[#Old]]\n')
  })

  it('follows aliases and folders, and leaves other notes alone', () => {
    const aliases = [{ alias: 'P', path: NOTE }]
    const text = '[[P#Old words]] [[v/Plan.md#Old words]] [[Else#Old words]] [[#Old words]] [[Gone#Old words]]'
    expect(links(note, 1, 'New', text, { aliases, paths: ['/v/Else.md'] }).after)
      .toBe('[[P#New]] [[v/Plan.md#New]] [[Else#Old words]] [[#Old words]] [[Gone#Old words]]')
  })

  it('finds a note whose name YAML has to escape', () => {
    const target = '/v/Say "hi".md'
    const renamed = renameHeading(target, '# Old', { index: 0, source: 'Old' }, 'New')
    const planner = headingPlanner({ changed: changedBy(renamed, target), paths: [target, '/v/Other.md'], aliases: [] })
    expect(planner.edit('/v/Other.md', '---\nup: "[[Say \\"hi\\"#Old]]"\n---\n').edit?.after)
      .toBe('---\nup: "[[Say \\"hi\\"#New]]"\n---\n')
  })

  it('never writes words into a bare YAML value that would end it', () => {
    const header = (line: string, words: string) => links('# Old\n', 0, words, `---\n${line}\n---\n`)
    for (const words of ['Decisions: 2026', 'Decisions #2']) {
      expect(header('summary: See [[Plan#Old]]', words), words)
        .toMatchObject({ after: '---\nsummary: See [[Plan#Old]]\n---\n', links: 0, broken: 1 })
    }
    expect(header('summary: See [[Plan#Old]]', 'Then:now').after).toContain('See [[Plan#Then:now]]')
    // A tag does not hide what the change would do.
    expect(header('created: !!timestamp 2025-01-01\nsummary: See [[Plan#Old]]', 'Decisions: 2026')).toMatchObject({ links: 0, broken: 1 })
    // Each of these is safe on its own, but not both.
    const twins = '---\n"[[Plan#Old]]": one\n"[[Plan#old]]": two\n---\n'
    expect(links('# Old\n', 0, 'New', `${twins}[[Plan#Old]]\n`)).toMatchObject({ after: `${twins}[[Plan#New]]\n`, links: 1, broken: 2 })
    // These quotes are part of the text. Those are not, and a list has its own rules.
    expect(header('summary: See "the [[Plan#Old]]"', 'Decisions: 2026')).toMatchObject({ links: 0, broken: 1 })
    expect(header('up: [[Plan#Old]]', 'Decisions: 2026').after).toContain('up: [[Plan#Decisions: 2026]]')
    expect(header('up: [[Plan#Old]]', 'Decisions #2')).toMatchObject({ links: 0, broken: 1 })
    expect(header('all:\n  - See [[Plan#Old]]\n  - "[[Plan#Old]]"', 'Decisions: 2026'))
      .toMatchObject({ after: '---\nall:\n  - See [[Plan#Old]]\n  - "[[Plan#Decisions: 2026]]"\n---\n', broken: 1 })
    expect(header('summary: "See [[Plan#Old]]"', 'Decisions: 2026').after).toContain('"See [[Plan#Decisions: 2026]]"')
    expect(links('# Old\n', 0, 'Decisions: 2026', 'See [[Plan#Old]]').after).toBe('See [[Plan#Decisions: 2026]]')
  })

  it('leaves code in a table alone, also with Windows line endings', () => {
    const table = '| a | b |\n| - | - |\n| ` | `[[Plan#Old]]` |\n| x | [[Plan#Old]] |\n'
    for (const text of [table, table.replaceAll('\n', '\r\n')]) {
      expect(links('# Old\n', 0, 'New', text)).toMatchObject({
        after: text.replace('x | [[Plan#Old]]', 'x | [[Plan#New]]'), links: 1, broken: 0
      })
    }
  })

  it('stays quick with 8,000 headings and a link to each', () => {
    const time = (count: number): number => {
      const names = Array.from({ length: count }, (_, i) => `Part ${i}`)
      const start = performance.now()
      const { after, links: changed } = links(
        names.map((name) => `# ${name}\n`).join('\n'), count - 1, 'Last', names.map((name) => `[[Plan#${name}]]\n`).join('\n'))
      const taken = performance.now() - start
      expect(changed).toBe(1)
      expect(after).toContain('[[Plan#Last]]')
      return taken
    }
    const best = (count: number): number => Math.min(time(count), time(count), time(count))
    // Four times the headings take about four times as long, on any machine.
    // Comparing every heading with every link takes sixteen times as long.
    expect(best(8000)).toBeLessThan(best(2000) * 10)
  }, 60_000)

  it('leaves converted documents and distilled quotes alone', () => {
    for (const text of ['---\nkind: document\n---\n[[Plan#Old words]]', '---\nkind: concept\n---\n> [[Plan#Old words]]']) {
      expect(links(note, 1, 'New', text)).toEqual({ after: text, links: 0, broken: 0, wrong: 0 })
    }
  })

  it('leaves a link that still opens the heading', () => {
    expect(links(note, 1, '**OLD** words', '[[Plan#Old words]]').links).toBe(0)
  })

  it('writes link text without the marks of the heading', () => {
    expect(links(note, 1, 'The **big** `idea`', '[[Plan#Old words]]').after).toBe('[[Plan#The big idea]]')
    expect(links(note, 1, 'C# [draft]', '[[Plan#Old words]]').after).toBe('[[Plan#C# draft]]')
    expect(links(note, 1, 'A \\* b', '[[Plan#Old words]]').after).toBe('[[Plan#A * b]]')
  })

  it('counts links that no text can point at the new words', () => {
    expect(links(note, 1, 'A | B', '[[Plan#Old words]]'))
      .toEqual({ after: '[[Plan#Old words]]', links: 0, broken: 1, wrong: 0 })
    // The editor looks for the two apostrophes that YAML needs here.
    expect(links(note, 1, "Ada's", "---\nup: '[[Plan#Old words]]'\n---\n")).toMatchObject({ links: 0, broken: 1 })
  })

  it('follows only the heading a link opened, when two have the same words', () => {
    const twice = '# Same\n\n# Same\n'
    expect(links(twice, 0, 'New', '[[Plan#Same]]').after).toBe('[[Plan#New]]')
    expect(links(twice, 1, 'New', '[[Plan#Same]]')).toMatchObject({ links: 0, broken: 0, wrong: 0 })
  })

  it('counts links that would open another heading with the same words', () => {
    // Links to Last would now open the renamed heading before it.
    expect(links(note, 1, 'Last', '[[Plan#Last]] [[Plan#Old words]]'))
      .toEqual({ after: '[[Plan#Last]] [[Plan#Last]]', links: 1, broken: 0, wrong: 1 })
    // The renamed heading is behind the first Plan, so nothing can reach it.
    expect(links(note, 2, 'Plan', '[[Plan#Last]]')).toMatchObject({ links: 0, broken: 1, wrong: 0 })
  })

  it('respells a link to another heading when the new words take it over', () => {
    const marks = '# One\n\n# foo_bar\n'
    expect(links(marks, 0, 'foobar', '[[Plan#foo_bar]]').links).toBe(0)
    expect(links('# One\n\n# **Two** b\n\n# x\n', 0, 'Two  b', '[[Plan#Two b]]')).toMatchObject({ wrong: 1 })
  })
})
