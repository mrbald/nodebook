import { describe, expect, it } from 'vitest'
import { answerChanges, chooseNotes, hasText, markNote, nextAnswer, readAnswer, writeAnswer, type OlderNote } from './revisit'

const TODAY = '2026-12-30'
const note = (path: string, over: Partial<OlderNote> = {}): OlderNote =>
  ({ path: `/v/${path}.md`, changed: '2026-06-10', links: 0, answer: null, ...over })
const answer = (revisit: string | null, revisited: string | null = null): OlderNote['answer'] => ({ revisited, revisit })
const chosen = (notes: OlderNote[], today = TODAY): string[] =>
  chooseNotes(notes, today).map(({ path }) => path.slice(3, -3))

describe('choosing notes', () => {
  it('puts due notes first, longest waiting first, then unanswered ones by links and age', () => {
    expect(chosen([
      note('few', { links: 1 }),
      note('older', { changed: '2026-01-01' }),
      note('many', { links: 8 }),
      note('today', { answer: answer('2026-12-30') }),
      note('late', { answer: answer('2026-12-03') })
    ])).toEqual(['late', 'today', 'many', 'few', 'older'])
  })

  it('shows five at most, and one more takes the place of an answered note', () => {
    const notes = ['a', 'b', 'c', 'd', 'e', 'f'].map((name) => note(name))
    expect(chosen(notes)).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(chosen([...notes].reverse())).toEqual(['a', 'b', 'c', 'd', 'e'])
    notes[1].answer = answer('2027-01-29', TODAY)
    expect(chosen(notes)).toEqual(['a', 'c', 'd', 'e', 'f'])
  })

  it('passes over a page with nothing to read, unless the reader asked for it back', () => {
    const notes = ['a', 'b', 'c'].map((name) => note(name))
    notes[1].answer = answer('2026-12-01')
    expect(chooseNotes(notes, TODAY, (path) => path === '/v/c.md').map(({ path }) => path)).toEqual(['/v/b.md', '/v/c.md'])
    for (const blank of ['', '# 2026-10-01\n\n', '---\ntags: a\n---\n# Ada\n## Life\n']) expect(hasText(blank)).toBe(false)
    for (const text of ['Words', '# Ada\n\n#tag', '---\ntags: a\n---\n[[Ada]]']) expect(hasText(text)).toBe(true)
  })

  it('leaves out notes answered for later or never, and brings the first back on its day', () => {
    const notes = [note('later', { answer: answer('2027-01-29', TODAY) }), note('never', { answer: answer('never') })]
    expect(chosen(notes)).toEqual([])
    expect(chosen(notes, '2027-01-28')).toEqual([])
    expect(chosen(notes, '2027-01-29')).toEqual(['later'])
  })

  it('waits 30 days, from the last change or from the day in the name', () => {
    expect(chosen([note('29 days', { changed: '2026-12-01' }), note('30 days', { changed: '2026-11-30' })])).toEqual(['30 days'])
    expect(chosen([note('Journal/2026-12-20'), note('Journal/2027-03-01'), note('Journal/2026-07-01')]))
      .toEqual(['Journal/2026-07-01'])
    expect(chosen([note('unknown', { changed: null })])).toEqual([])
  })

  it('takes a date it cannot read as no answer', () => {
    for (const text of ['soon', '2026-02-30', '30/12/2026', '2026-13-01']) {
      expect(chosen([note('n', { answer: answer(text) })])).toEqual(['n'])
      expect(chosen([note('n', { answer: answer(text), changed: '2026-12-29' })])).toEqual([])
    }
  })

  it('says why each note is here', () => {
    const why = (over: Partial<OlderNote>): string => chooseNotes([note('n', over)], TODAY)[0].why
    expect(why({ answer: answer('2026-12-03') })).toBe('due since 3 December')
    expect(why({ answer: answer('2025-12-03') })).toBe('due since 3 December 2025')
    expect(why({ answer: answer(TODAY) })).toBe('due today')
    expect(why({ links: 8 })).toBe('8 notes link here')
    expect(why({ links: 1 })).toBe('1 note links here')
    expect(why({})).toBe('not changed since June')
    expect(why({ changed: '2024-06-10' })).toBe('not changed since June 2024')
  })
})

describe('the next visit', () => {
  const next = (revisited: string | null, revisit: string | null): string | null =>
    nextAnswer({ revisited, revisit }, TODAY, true).revisit

  it('starts at 30 days and then doubles the last gap', () => {
    expect(next(null, null)).toBe('2027-01-29')
    expect(next('2026-11-30', '2026-12-30')).toBe('2027-02-28')
    expect(next('2026-10-01', '2026-11-30')).toBe('2027-04-29')
  })

  it('starts again when the last gap cannot be read', () => {
    expect(next(null, '2026-12-30')).toBe('2027-01-29')
    expect(next('last week', '2026-12-30')).toBe('2027-01-29')
    expect(next('2026-12-30', '2026-12-01')).toBe('2027-01-29')
    expect(next('2026-12-01', 'never')).toBe('2027-01-29')
  })

  it('never goes further than ten years', () => {
    expect(next('0001-01-01', '9999-12-31')).toBe('2036-12-27')
  })

  it('stops, and refuses a day that is not one', () => {
    expect(nextAnswer({ revisited: null, revisit: null }, TODAY, false)).toEqual({ revisited: TODAY, revisit: 'never' })
    expect(() => nextAnswer({ revisited: null, revisit: null }, 'today', true)).toThrow('Invalid date')
  })
})

describe('asking for a note back', () => {
  it('gives it a day by the same rule as an answer, and says which', () => {
    expect(markNote('Text', TODAY)).toEqual({
      changes: [{ from: 0, to: 0, insert: '---\nrevisited: 2026-12-30\nrevisit: 2027-01-29\n---\n' }], day: '29 January 2027'
    })
    const dated = (revisited: string, revisit: string): string => `---\nrevisited: ${revisited}\nrevisit: ${revisit}\n---\nText`
    const written = (note: string): string[] | undefined => markNote(note, TODAY)?.changes.map(({ insert }) => insert)
    expect(written(dated('2026-10-31', '2026-12-30'))).toEqual([TODAY, '2027-04-29'])
    expect(written(dated('2026-10-31', 'never'))).toEqual([TODAY, '2027-01-29'])
    expect(markNote('Text', '2027-01-01')?.day).toBe('31 January')
  })

  it('changes nothing when a day is still to come', () => {
    const later = '---\nrevisit: 2026-12-31\n---\nText'
    expect(markNote(later, TODAY)).toEqual({ changes: [], day: '31 December' })
    expect(markNote(later, '2026-12-31')?.day).toBe('30 January 2027')
  })

  it('refuses a header it cannot read', () => {
    expect(markNote('---\ntitle: a: b\n---\n', TODAY)).toBeNull()
  })
})

describe('writing the answer', () => {
  const given = { revisited: TODAY, revisit: '2027-02-28' }

  it('adds a header to a note without one, in its own line endings', () => {
    expect(writeAnswer('# Ada\r\n\r\nText', given))
      .toBe('---\r\nrevisited: 2026-12-30\r\nrevisit: 2027-02-28\r\n---\r\n# Ada\r\n\r\nText')
    expect(writeAnswer('', given)).toBe('---\nrevisited: 2026-12-30\nrevisit: 2027-02-28\n---\n')
    // A rule at the top is not a header.
    expect(writeAnswer('---\nProse.\n---\n', given)).toBe('---\nrevisited: 2026-12-30\nrevisit: 2027-02-28\n---\n---\nProse.\n---\n')
  })

  it.each(['\n', '\r\n'])('adds two lines to a header and changes nothing else (%j)', (eol) => {
    const head = ['---', '# mine', 'tags: [a,  "b"]   # two', '', "born:   '1815'", 'list:', '  - one'].join(eol) + eol
    const rest = `---${eol}# Ada${eol}revisit: in prose \n mixed\r\n`
    expect(writeAnswer(head + rest, given)).toBe(`${head}revisited: 2026-12-30${eol}revisit: 2027-02-28${eol}${rest}`)
  })

  it('replaces only the values, and keeps order, quotes, spacing and comments', () => {
    const before = '---\r\nrevisit:  "2026-12-30"  # my date\r\nborn: 1815\r\nrevisited: 2026-11-30 \r\n---\r\nText'
    const after = '---\r\nrevisit:  "2027-02-28"  # my date\r\nborn: 1815\r\nrevisited: 2026-12-30 \r\n---\r\nText'
    expect(writeAnswer(before, given)).toBe(after)
    expect(writeAnswer("---\n'Revisit': 'never'\nrevisited: # when\n---\n", given))
      .toBe("---\n'Revisit': '2027-02-28'\nrevisited: 2026-12-30 # when\n---\n")
    expect(writeAnswer('---\nrevisit:\nrevisited: 2026-11-30\n---', given))
      .toBe('---\nrevisit: 2027-02-28\nrevisited: 2026-12-30\n---')
  })

  it('reads back what it wrote, and a second answer replaces the first', () => {
    const once = writeAnswer('Text', given)!
    expect(readAnswer(once)).toEqual(given)
    expect(writeAnswer(once, given)).toBe(once)
    expect(writeAnswer(once, { revisited: '2027-03-01', revisit: 'never' }))
      .toBe('---\nrevisited: 2027-03-01\nrevisit: never\n---\nText')
  })

  it('leaves names that only look like these alone', () => {
    const before = '---\nrevisit-plan: x\nold:\n  revisit: 2020-01-01\n---\n'
    expect(writeAnswer(before, given)).toBe('---\nrevisit-plan: x\nold:\n  revisit: 2020-01-01\nrevisited: 2026-12-30\nrevisit: 2027-02-28\n---\n')
  })

  it('keeps an indented comment at the top of a header', () => {
    const before = '---\n  # personal\naliases: [Al]\nrevisit: never\n---\n'
    expect(readAnswer(before).revisit).toBe('never')
    expect(writeAnswer(before, given)).toBe('---\n  # personal\naliases: [Al]\nrevisit: 2027-02-28\nrevisited: 2026-12-30\n---\n')
  })

  it('refuses to change a value that other lines may need or may be part of', () => {
    const header = (...lines: string[]): string | null => writeAnswer(['---', ...lines, '---', ''].join('\n'), given)
    expect(header('revisit: &due 2026-06-10', 'deadline: *due')).toBeNull()
    expect(header('revisit: |', '  text')).toBeNull()
    expect(header('revisit: "Discuss', '  #budget"')).toBeNull()
    expect(header('revisit: discuss it', '  next week')).toBeNull()
    expect(header('note: "one', 'revisit: two"')).toBeNull()
    expect(header("note: 'it''s one", "revisit: two'")).toBeNull()
    expect(header('tags: [one,', 'revisit: 2026-01-01, two]')).toBeNull()
    expect(header('title: &anchor "discuss', 'revisit: draft"')).toBeNull()
    expect(header('title: !!str "discuss', 'revisit: draft"')).toBeNull()
    expect(header('title: |', '  one', '  revisit: two')).toContain('  revisit: two\nrevisited: 2026-12-30\nrevisit: 2027-02-28\n')
    // A tag, and spaces after the dashes, are still a header. A second one would hide the first.
    expect(header('created: !!timestamp 2025-01-01', 'mine: !own [a]')).toContain('revisited: ')
    const spaced = writeAnswer('--- \nprivate: yes\n---\t\n\nText\n', given)!
    expect(spaced).toMatch(/^--- \nprivate: yes\nrevisited: .*\nrevisit: .*\n---\t\n\nText\n$/)
    expect(readAnswer(spaced)).toEqual(given)
    expect(writeAnswer('---\nprivate: yes\n---\rText\n', given)).toBeNull()
    // Two rules are not a header.
    const rules = '---\n# Weekly meeting\nWhen: Friday\n\n----\n\nBring the budget.\n'
    expect(writeAnswer(rules, given)).toMatch(/^---\nrevisited: .*\nrevisit: .*\n---\n/)
    expect(writeAnswer(rules, given)!.endsWith(rules)).toBe(true)
    // Not YAML, so nobody can say what a line in it means.
    expect(header('title: a: b')).toBeNull()
    // The names of these keys hold a colon, or the open quote is in a list.
    expect(header('dc:title: "discuss', 'revisit: draft"')).toBeNull()
    expect(header('"dc:title": "discuss', 'revisit: draft"')).toBeNull()
    expect(header('notes:', '- "one', 'revisit: two"')).toBeNull()
    expect(header('notes:', '- say: "one', 'revisit: two"')).toBeNull()
    // Closed on their own line, so the next line is a key.
    expect(header('a: "one" # x', "b: 'it''s'", 'c: [x, "y"] # z', 'd: {e: f}', 'g: [[Ada]]', 'revisit: never')).toContain('\nrevisit: 2027-02-28\n')
  })

  it('finds a header whose first key has quotes or a colon inside', () => {
    for (const first of ['"dc:title": Draft', "'a b': c", 'dc:title: Draft']) {
      expect(writeAnswer(`---\n${first}\nrevisit: never\n---\n# A\n`, given))
        .toBe(`---\n${first}\nrevisit: 2027-02-28\nrevisited: 2026-12-30\n---\n# A\n`)
    }
  })

  it('never puts a date in place of other words', () => {
    for (const line of [
      'revisit: "[[Trip plan]]"', "revisited: '[[Trip plan]]'", 'revisit: [[Trip plan]]', 'Revisit: with [[Ada|her]] soon',
      'revisit: discuss [[Trip plan|option #1]]', 'revisit: Call Anna before renewing', 'revisit: 2026-02-30'
    ]) {
      const note = `---\n${line}\n---\nText`
      expect(writeAnswer(note, given)).toBeNull()
      expect(writeAnswer(note, { revisited: TODAY, revisit: 'never' })).toBeNull()
      expect(markNote(note, TODAY)).toBeNull()
    }
    expect(writeAnswer('---\nrevisit: never # [[Trip plan]]\n---\n', given)).toContain('revisit: 2027-02-28 # [[Trip plan]]\n')
  })

  it('refuses a file whose lines end in `\\r` alone, where no header is read', () => {
    expect(writeAnswer('# Old\r\rText\r', given)).toBeNull()
    expect(writeAnswer('# Old\r\rText\r\n\r\nMore\r\n', given)).toMatch(/^---\r\nrevisited: /)
    // The editor shows these properties, and a second header would push them into the text.
    expect(writeAnswer('---\ntags: a\r---\nBody\n', given)).toBeNull()
  })

  it('names only the places that change', () => {
    const note = '---\nrevisit: "never" # mine\ntags: a\n---\nText'
    expect(answerChanges(note, given)).toEqual([
      { from: note.indexOf('never'), to: note.indexOf('never') + 5, insert: '2027-02-28' },
      { from: note.indexOf('---\nText'), to: note.indexOf('---\nText'), insert: 'revisited: 2026-12-30\n' }
    ])
  })

  it('refuses a header it cannot read', () => {
    expect(writeAnswer('\uFEFF---\ntags: a\n---\n', given)).toBeNull()
    expect(writeAnswer('---\nrevisit:\n  - 2026-01-01\n  - never\n---\n', given)).toBeNull()
    expect(writeAnswer('---\n\ntags: a\n---\n', given)).toBeNull()
  })
})
