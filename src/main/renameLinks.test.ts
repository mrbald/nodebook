import { describe, expect, it } from 'vitest'
import { renamePlanner } from './renameLinks'

/** Rename `from` to `to` in a vault of `paths`, and rewrite one note's text. */
function rename(
  [from, to]: [string, string],
  file: string,
  content: string,
  others: string[] = []
): { text: string; links: number; broken: number; path: string } {
  const abs = (path: string): string => `/vault/${path}`
  const paths = [...new Set([from, file, ...others])].map(abs)
  const planner = renamePlanner({
    paths,
    moves: new Map([[abs(from), abs(to)]]),
    root: '/vault'
  })
  const { edit, broken } = planner.edit(abs(file), content)
  return {
    text: edit?.after ?? content,
    links: edit?.links ?? 0,
    broken,
    path: (edit?.path ?? '').replace('/vault/', '')
  }
}

const OLD: [string, string] = ['Old.md', 'New.md']

describe('renamePlanner', () => {
  it.each([
    ['a plain link', 'See [[Old]].', 'See [[New]].'],
    ['an alias', '[[Old|the old one]]', '[[New|the old one]]'],
    ['a heading', '[[Old#Part 2]]', '[[New#Part 2]]'],
    ['a heading and an alias', '[[Old#Part 2|here]]', '[[New#Part 2|here]]'],
    ['padding', '[[ Old | x ]]', '[[ New | x ]]'],
    ['an alias in a table', '| a |\n| - |\n| [[Old\\|x]] |', '| a |\n| - |\n| [[New\\|x]] |'],
    ['a written extension', '[[Old.md]]', '[[New.md]]'],
    ['a typed field', 'supports:: [[Old]]', 'supports:: [[New]]'],
    ["a link in the reader's own quote", '> as [[Old]] says', '> as [[New]] says'],
    ['every link of a map',
      '> ```map\n> note: [[Old|her]]\n> hide notes: x, [[Old]], [[Other]]\n> expand: [[Old#Life]]\n> place: [[Old]] 1, -2\n> pin: [[Old]] 0, 0\n> ```',
      '> ```map\n> note: [[New|her]]\n> hide notes: x, [[New]], [[Other]]\n> expand: [[New#Life]]\n> place: [[New]] 1, -2\n> pin: [[New]] 0, 0\n> ```'],
    ['the conditions of a list',
      '> ```list\n> author:: [[Old|her]]\n> note:: see [[Old]]\n> ```', '> ```list\n> author:: [[New|her]]\n> note:: see [[New]]\n> ```'],
    ['a list that ends its lines with a bare CR', '```list\nauthor:: [[Old]]\r```\n', '```list\nauthor:: [[New]]\r```\n'],
    ['several links on a line', '[[Old]] and [[Old|b]]', '[[New]] and [[New|b]]']
  ])('follows %s', (_name, before, after) => {
    expect(rename(OLD, 'A.md', before).text).toBe(after)
  })

  it.each([
    ['inline code', '`[[Old]]`'],
    ['code in a table', '| a | b |\n| - | - |\n| ` | `[[Old\\|x]]` |'],
    ['a fenced block', '```\n[[Old]]\n```'],
    ['a condition in another code block', '```text\nauthor:: [[Old]]\n```'],
    ['inline code in a condition of a list', '```list\nexample:: `[[Old]]`\n```'],
    ['a line a map cannot read', '```map\nzoom: [[Old]]\nhide notes: `x, [[Old]], y`\n```'],
    ['a map beside a bullet, which stays code', '- ```map\n  note: [[Old]]\n  ```'],
    ['a list beside a bullet, which stays code', '- ```list\n  author:: [[Old]]\n  ```'],
    ['a line a list cannot read', '```list\n[[Old]]\n```'],
    ['an indented block', 'Text\n\n    [[Old]]\n'],
    ['plain text', 'Old is a word, and author:: Old is a value'],
    ['a different case', '[[old]]'],
    ['a missing note', '[[Older]]']
  ])('leaves %s alone', (_name, content) => {
    expect(rename(OLD, 'A.md', content)).toMatchObject({ text: content, links: 0, broken: 0 })
  })

  it('never makes a source line that is no longer YAML', () => {
    const claim = '---\nkind: claim\nsource: Old\n---\n[[Old]]\n'
    expect(rename(['Old.md', 'New: Q1.md'], 'A.md', claim))
      .toMatchObject({ text: claim.replace('[[Old]]', '[[New: Q1]]'), links: 1, broken: 1 })
    expect(rename(['Old.md', 'New #1.md'], 'A.md', claim)).toMatchObject({ broken: 2 })
  })

  it('changes nothing outside the link in a CRLF file', () => {
    const { text } = rename(OLD, 'A.md', '---\r\nup: "[[Old]]"\r\n---\r\n# A\r\n\r\n[[Old]]\t \r\n\r\n\r\nend')
    expect(text).toBe('---\r\nup: "[[New]]"\r\n---\r\n# A\r\n\r\n[[New]]\t \r\n\r\n\r\nend')
  })

  it('renames to and from Cyrillic names', () => {
    expect(rename(['Заметка.md', 'Новая заметка.md'], 'A.md', 'См. [[Заметка#Часть|тут]] 🙂 [[Заметка]]').text)
      .toBe('См. [[Новая заметка#Часть|тут]] 🙂 [[Новая заметка]]')
  })

  it('updates the outline and the Edges of a map', () => {
    expect(rename(OLD, 'Plan.map.md', '# Plan\n\n- [[Old]]\n  - [[Other]]\n\n## Edges\n\n- [[Old]] supports:: [[Other]]\n', ['Other.md']).text)
      .toBe('# Plan\n\n- [[New]]\n  - [[Other]]\n\n## Edges\n\n- [[New]] supports:: [[Other]]\n')
  })

  it('updates every link the map view shows, even where Markdown sees code', () => {
    const map = (name: string): string =>
      `# Plan\n\n- [[${name}]] and [[${name}|x]]\n\n## Edges\n\n    - [[${name}]] uses [[Thing]]\n\t* [[Thing]] needs [[${name}]]\r\n`
    expect(rename(OLD, 'Plan.map.md', map('Old'), ['Thing.md'])).toMatchObject({ text: map('New'), links: 4 })
    // The same text in an ordinary note is code.
    expect(rename(OLD, 'Plan.md', map('Old'), ['Thing.md']).links).toBe(2)
  })

  it('reports where a renamed note that links to itself now is', () => {
    expect(rename(OLD, 'Old.md', '[[Old]]')).toMatchObject({ path: 'New.md', text: '[[New]]' })
  })

  describe('folders', () => {
    it('keeps the folder prefix a writer used', () => {
      expect(rename(['work/Old.md', 'work/New.md'], 'A.md', '[[work/Old]] [[Old]]').text).toBe('[[work/New]] [[New]]')
    })

    it('follows a renamed folder only where the link names it', () => {
      const abs = (path: string): string => `/vault/${path}`
      const planner = renamePlanner({
        paths: ['work/a/X.md', 'work/Y.md', 'A.md'].map(abs),
        moves: new Map([['work/a/X.md', 'job/a/X.md'], ['work/Y.md', 'job/Y.md']].map(([a, b]) => [abs(a), abs(b)])),
        root: '/vault'
      })
      expect(planner.edit(abs('A.md'), '[[work/a/X]] [[a/X]] [[X]] [[work/Y]]').edit?.after)
        .toBe('[[job/a/X]] [[a/X]] [[X]] [[job/Y]]')
      expect(planner.edit(abs('A.md'), '[[a/X]] [[X]]').edit).toBeNull()
    })

    it('decides by the linking note when two notes share a name', () => {
      const change: [string, string] = ['a/Note.md', 'a/New.md']
      expect(rename(change, 'a/In.md', '[[Note]]', ['b/Note.md']).text).toBe('[[New]]')
      expect(rename(change, 'b/In.md', '[[Note]]', ['b/Note.md']).links).toBe(0)
      expect(rename(change, 'c/In.md', '[[b/Note]] [[a/Note]]', ['b/Note.md']).text).toBe('[[b/Note]] [[a/New]]')
    })
  })

  describe('name clashes', () => {
    it('adds a folder when the new name is already taken elsewhere', () => {
      expect(rename(['b/Old.md', 'b/Taken.md'], 'A.md', '[[Old]]', ['a/Taken.md']).text).toBe('[[b/Taken]]')
    })

    it('keeps links to a note whose name the rename made ambiguous', () => {
      // From a/, `[[Taken]]` would now mean the renamed neighbour.
      expect(rename(['a/Old.md', 'a/Taken.md'], 'a/In.md', '[[Taken]] [[Old]]', ['b/Taken.md']).text)
        .toBe('[[b/Taken]] [[Taken]]')
    })

    it('does not let a link slide to the namesake that is left', () => {
      expect(rename(['a/Same.md', 'a/New.md'], 'c/In.md', '[[Same]]', ['b/Same.md']).text).toBe('[[New]]')
    })

    it('can still name a note at the vault root', () => {
      expect(rename(['a/Old.md', 'a/Top.md'], 'a/In.md', '[[Top]]', ['Top.md']).text).toBe('[[vault/Top]]')
    })
  })

  describe('YAML header', () => {
    it('follows links in any value and keeps quote: exact', () => {
      const note = (name: string): string =>
        `---\nup: "[[${name}]]"\nsee: ["[[${name}|x]]", '[[Other]]']\nlist:\n  - "[[${name}]]"\n` +
        'quote: "[[Old]]"\ncite:\n  - quote: |\n      [[Old]]\n    where: "[[Old]]"\n---\nBody\n'
      expect(rename(OLD, 'A.md', note('Old')).text).toBe(note('New'))
    })

    it('follows a link under a name Nodebook reserves, in a note the reader wrote', () => {
      expect(rename(OLD, 'A.md', '---\nquote: "[[Old]]"\nwhere: "[[Old]]"\n---\n').text)
        .toBe('---\nquote: "[[New]]"\nwhere: "[[New]]"\n---\n')
    })

    it('escapes the new name for the quotes around it', () => {
      expect(rename(['Old.md', `It's "so".md`], 'A.md', `---\na: "[[Old]]"\nb: '[[Old]]'\n---\n[[Old]]`).text)
        .toBe(`---\na: "[[It's \\"so\\"]]"\nb: '[[It''s "so"]]'\n---\n[[It's "so"]]`)
    })

    it('follows the source a distilled note cites, but not a source: the reader wrote', () => {
      const claim = '---\nkind: claim\nsource: Old\nquote: "Old"\n---\n# C\n'
      expect(rename(OLD, 'C.md', claim).text).toBe(claim.replace('source: Old', 'source: New'))
      expect(rename(OLD, 'C.md', '---\nsource: Old\n---\n').links).toBe(0)
    })
  })

  describe('distilled notes', () => {
    it('keeps quoted passages exact and follows the rest', () => {
      expect(rename(OLD, 'C.md', '---\nkind: concept\n---\n> said [[Old]]\n\nsupports:: [[Old]]\n').text)
        .toBe('---\nkind: concept\n---\n> said [[Old]]\n\nsupports:: [[New]]\n')
    })

    it('follows plain names in a theme list', () => {
      const theme = (name: string): string => `---\nkind: theme\n---\n# T\n\n- ${name}\n- Other\n`
      expect(rename(OLD, 'T.md', theme('Old'), ['Other.md']).text).toBe(theme('New'))
    })

    it('leaves a code block in a theme alone', () => {
      const theme = (name: string): string => `---\nkind: theme\n---\n# T\n\n- ${name}\n\n\`\`\`\n- Old\n\`\`\`\n`
      expect(rename(OLD, 'T.md', theme('Old'))).toMatchObject({ text: theme('New'), links: 1 })
    })

    it('never edits a converted document', () => {
      expect(rename(OLD, 'Book.md', '---\nkind: document\n---\n[[Old]]\n').links).toBe(0)
    })
  })

  describe('with aliases', () => {
    const [ada, file, other] = ['/vault/Ada.md', '/vault/A.md', '/vault/Other.md']
    const renamed = (from: string, to: string) => renamePlanner({
      paths: [ada, file, other],
      moves: new Map([[from, to]]),
      root: '/vault',
      aliases: [{ alias: 'Countess', path: ada }]
    }).edit(file, '[[Countess]] [[Countess|her]] [[Ada]] [[Other]]').edit?.after

    it('leaves a link that reaches the renamed note through its alias', () => {
      expect(renamed(ada, '/vault/Lovelace.md')).toBe('[[Countess]] [[Countess|her]] [[Lovelace]] [[Other]]')
    })

    describe('when a note becomes a map, which has no aliases, or the other way round', () => {
      const index = (from: string, to: string, ...claimedBy: string[]) => renamePlanner({
        paths: [from, '/vault/L.md', '/vault/Z.md'],
        moves: new Map([[from, to]]),
        root: '/vault',
        aliases: claimedBy.map((path) => ({ alias: 'Index', path }))
      }).edit('/vault/L.md', 'same_as:: [[Index]]').edit?.after

      it('names the note the link reached', () => {
        expect(index('/vault/A.md', '/vault/A.map.md', '/vault/A.md')).toBe('same_as:: [[A.map]]')
        // The map gets its aliases back, and must not take the link.
        expect(index('/vault/A.map.md', '/vault/A.md', '/vault/A.map.md', '/vault/Z.md')).toBe('same_as:: [[Z]]')
      })

      it('leaves an alias several notes claim alone, since it names no one note', () => {
        expect(index('/vault/A.md', '/vault/A.map.md', '/vault/A.md', '/vault/Z.md')).toBeUndefined()
        expect(index('/vault/M.md', '/vault/B.md', '/vault/M.md', '/vault/Z.md')).toBeUndefined()
        expect(index('/vault/Z1.md', '/vault/B.md', '/vault/Z1.md', '/vault/Z.md')).toBeUndefined()
      })
    })

    it('names the note when the rename takes its alias', () => {
      expect(renamed(other, '/vault/Countess.md')).toBe('[[Ada]] [[Ada|her]] [[Ada]] [[Countess]]')
    })
  })

  it('counts links that no text can point at the new name', () => {
    expect(rename(['Old.md', 'C# notes.md'], 'A.md', '[[Old]] [[Old|x]]')).toMatchObject({ links: 0, broken: 2 })
  })
})
