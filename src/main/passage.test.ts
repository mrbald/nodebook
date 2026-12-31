import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { harvest } from './harvest'
import { passageFinder } from './passage'

function findPassage(body: string, query: string, title: string): { snippet: string; passage?: string } {
  const db = new Database(':memory:')
  try {
    return passageFinder(db, query).find(body, title)
  } finally {
    db.close()
  }
}

const filler = 'Nothing to see in this line of the note.\n\n'.repeat(40)

describe('passageFinder', () => {
  it('finds the text when the title has the other words of the query', () => {
    const body = `# Cogwheel\n\n${filler}The wheel is of brass and very old.\n\n${filler}`
    const { snippet, passage } = findPassage(body, 'cogwheel brass', 'Cogwheel')
    expect(passage).toContain('wheel is of brass and very')
    expect(snippet).toContain('<mark>brass</mark>')
    expect(snippet).not.toContain('Cogwheel')
  })

  it('takes the text over a title with the same word', () => {
    const body = `# Cogwheel\n\n${filler}A cogwheel turned.\n`
    expect(findPassage(body, 'cogwheel', 'Cogwheel').passage).toContain('A cogwheel turned.')
  })

  it('has no passage when only the title matches, and shows the title', () => {
    const { snippet, passage } = findPassage(`# Cogwheel parts\n\n${filler}`, 'cogwheel', 'Cogwheel parts')
    expect(passage).toBeUndefined()
    expect(snippet).toMatch(/^# <mark>Cogwheel<\/mark> parts/)
    expect(findPassage('Some text.', 'elsewhere', 'Elsewhere')).toEqual({ snippet: 'Some text.' })
  })

  it('prefers the place with the most words of the query, and the first of those', () => {
    const body = `# Clock\n\n${filler}Some brass.\n\n${filler}A brass wheel, first.\n\n${filler}A brass wheel, second.\n`
    const { passage, snippet } = findPassage(body, 'wheel brass', 'Clock')
    expect(passage).toContain('A brass wheel, first')
    expect(snippet).toContain('A <mark>brass</mark> <mark>wheel</mark>')
  })

  it('keeps a later heading with the words of the title, which can be code', () => {
    const body = `# Gasket\n\n${filler}\`\`\`sh\n# Gasket\nfit it\n\`\`\`\n\n${filler}`
    expect(findPassage(body, 'gasket', 'Gasket').passage).toContain('# Gasket\nfit it')
    // The file name gave this title, and the first text of the note is code.
    expect(findPassage('```sh\n# Gasket\n```\n', 'gasket', 'Gasket').passage).toContain('# Gasket')
    // A note's header comes before the heading that gives the title.
    expect(findPassage(`---\nborn: 1791\n---\n\n# Gasket\n\n${filler}`, 'gasket', 'Gasket').passage).toBeUndefined()
    expect(findPassage(`---\npart: gasket\n---\n\n# Gasket\n\n${filler}`, 'gasket', 'Gasket').passage).toContain('part: gasket')
  })

  it('knows the title below a property or a quote, as the index does', () => {
    for (const top of ['workshop:: brass\n\n', 'workshop:: brass\r\nplace:: hall\r\n\r\n', '```sh\n# Other\n```\n\n', '> ']) {
      const body = `${top}# Gasket\n\n${filler}`
      expect(harvest('Note.md', body).title).toBe('Gasket')
      expect(findPassage(body, 'gasket', 'Gasket').passage).toBeUndefined()
      expect(findPassage(`${body}Replace the gasket in May.\n`, 'gasket', 'Gasket').passage).toContain('Replace the gasket')
      expect(findPassage(`${body}\`\`\`sh\n# Gasket\nfit it\n\`\`\`\n`, 'gasket', 'Gasket').passage).toContain('fit it')
    }
    const claim = `---\nkind: claim\n# Gasket\n---\n\nworkshop:: brass\n\n# Gasket\n\n${filler}`
    expect(findPassage(claim, 'gasket', 'Gasket').passage).toContain('kind: claim')
    expect(findPassage(claim.replace('# Gasket\n---', '---'), 'gasket', 'Gasket').passage).toBeUndefined()
    const book = `---\nkind: document\n---\nBy Ada\n\n# Gasket\n\n${filler}`
    expect(findPassage(book, 'gasket', 'Gasket').passage).toBeUndefined()
  })

  it('takes no part of a very long word for the start of a word', () => {
    const body = `${'x'.repeat(500)}brass\n\n${filler}Some brass here.\n`
    expect(findPassage(body, 'brass', '').passage).toContain('Some brass here')
  })

  it('compares words as the index does', () => {
    expect(findPassage('Η Μουσική παίζει.', 'ΜΟΥΣ', '').snippet).toBe('Η <mark>Μουσική</mark> παίζει.')
    // The index splits this word at its vowel signs.
    expect(findPassage('यह हिन्दी है', 'हिन्दी', '').passage).toBe('यह हिन्दी है')
    expect(findPassage('Un café noir.', 'CAFE', '').snippet).toBe('Un <mark>café</mark> noir.')
    expect(findPassage('Un cafe noir.', 'cafe\u0301', '').snippet).toBe('Un <mark>cafe</mark> noir.')
    expect(findPassage('Мои дела, мой дом.', 'мой', '').snippet).toBe('Мои дела, <mark>мой</mark> дом.')
    // A word can be typed in part.
    expect(findPassage('Old cogwheels.', 'cogw', '').snippet).toBe('Old <mark>cogwheels</mark>.')
  })

  it('shows whole words around the match, at either end of the note too', () => {
    const words = Array.from({ length: 300 }, (_, i) => `w${i}x`)
    for (const i of [0, 3, 150, 298, 299]) {
      const { snippet, passage } = findPassage(words.join(' '), `w${i}x`, '')
      expect(passage!.length).toBeGreaterThan(65)
      expect(passage!.length).toBeLessThanOrEqual(80)
      expect(words).toEqual(expect.arrayContaining(passage!.split(' ')))
      expect(snippet).toContain(`<mark>w${i}x</mark>`)
      expect(snippet.replace(/<\/?mark>|^…|…$/g, '')).toBe(passage)
    }
  })

  it('finds the place in a long text with no spaces, and splits no character', () => {
    const { passage } = findPassage(`${'😀,'.repeat(20_000)}brass${',😀'.repeat(20_000)}`, 'brass', '')
    expect(passage).toMatch(/^(?:😀|,)+brass(?:😀|,)+$/u)
  })
})
