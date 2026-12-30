import { describe, it, expect } from 'vitest'
import { factualLinks, formatJudgement, judgePrompt, judgeSheet, readJudgement, tally, type JudgeSheet } from './judge'
import { attachThemes, renderThemeNote, type EmittedNote } from '../emit'

const SOURCE =
  'Liberty is to faction what air is to fire, an\naliment without which it instantly expires. ' +
  'The latent causes of faction are thus sown in the nature of man.'

function note(name: string, links: [string, string][] = [], summary = 'A summary.'): EmittedNote {
  const content = [
    '---',
    'kind: concept',
    'source: Book',
    'cite:',
    '  - chunk: 0',
    '---',
    '',
    `# ${name}`,
    '',
    'source:: [[Book]]',
    ...links.map(([key, target]) => `${key}:: [[${target}]]`),
    '',
    summary,
    '',
    '> a quotation'
  ].join('\n')
  return { name, fileName: `${name}.md`, content }
}

const theme = (name: string, members: string[]): EmittedNote => ({
  name,
  fileName: `${name}.md`,
  content: renderThemeNote({ name, members, sourceName: 'Book' })
})

const SHEET: JudgeSheet = {
  notes: ['Liberty', 'Faction'],
  ideas: ['Liberty is a condition of faction.'],
  links: [
    { from: 'Faction', relation: 'depends_on', to: 'Liberty' },
    { from: 'Liberty', relation: 'depends_on', to: 'Faction' }
  ]
}

const QUOTE = 'Liberty is to faction what air is to fire'
const answer = (ideas: unknown[], links: unknown[]): string => JSON.stringify({ ideas, links })
const readIdea = (reply: object) => readJudgement(answer([{ id: 'I1', ...reply }], []), SOURCE, SHEET).ideas[0]
const readLink = (reply: object) => readJudgement(answer([], [{ id: 'L1', ...reply }]), SOURCE, SHEET).links[0]

describe('factualLinks', () => {
  it('keeps typed relations with their direction and leaves the rest out', () => {
    const notes = [
      note('Faction', [
        ['depends_on', 'Liberty'],
        ['about', 'Government'],
        ['mentions', 'Liberty'],
        ['related_to', 'Liberty'],
        ['same_as', 'Party']
      ]),
      note('Liberty', [['causes', 'Faction']])
    ]
    expect(factualLinks(notes)).toEqual([
      { from: 'Faction', relation: 'depends_on', to: 'Liberty' },
      { from: 'Liberty', relation: 'causes', to: 'Faction' }
    ])
  })

  it('leaves out part_of a theme page but keeps part_of another note', () => {
    const { notes } = attachThemes(
      [note('Veto', [['part_of', 'Executive power']]), note('Executive power')],
      new Map([
        ['Veto', 'Government'],
        ['Executive power', 'Government']
      ])
    )
    expect(factualLinks([...notes, theme('Government', ['Veto', 'Executive power'])])).toEqual([
      { from: 'Veto', relation: 'part_of', to: 'Executive power' }
    ])
  })
})

describe('judgePrompt', () => {
  it('shows the source, the notes and the numbered items, without headers or theme pages', () => {
    const notes = [theme('Government', ['Faction']), note('Faction', [['depends_on', 'Liberty']], 'Needs liberty.')]
    const sheet = judgeSheet(notes, ['An idea.'])
    expect(sheet.notes).toEqual(['Faction'])
    const { user } = judgePrompt(SOURCE, notes, sheet)
    expect(user).toContain(SOURCE)
    expect(user).toContain('[N1]\n# Faction')
    expect(user).toContain('Needs liberty.')
    expect(user).toContain('I1. An idea.')
    expect(user).toContain('L1. "Faction" depends on "Liberty"')
    expect(user).not.toContain('kind:')
    expect(user).not.toContain('# Government')
  })
})

describe('readJudgement', () => {
  it('accepts a yes whose quote is in the source, across a line break', () => {
    const idea = readIdea({ verdict: 'yes', note: 'N1', quote: 'air is to fire, an aliment without which' })
    // The report shows the words of the source, not the judge's copy of them.
    expect(idea).toMatchObject({ outcome: 'yes', note: 'Liberty', quote: 'air is to fire, an\naliment without which' })
    expect(readLink({ verdict: 'Yes', quote: QUOTE }).outcome).toBe('yes')
  })

  it('counts a yes without a real quote as not shown', () => {
    expect(readLink({ verdict: 'yes' }).outcome).toBe('not shown')
    expect(readLink({ verdict: 'yes', quote: 'Faction cannot live without liberty' }).outcome).toBe('not shown')
    expect(readLink({ verdict: 'yes', quote: 'faction' }).outcome).toBe('not shown')
  })

  it('counts an idea found in no real note as not shown', () => {
    expect(readIdea({ verdict: 'yes', quote: QUOTE }).outcome).toBe('not shown')
    expect(readIdea({ verdict: 'yes', note: 'N9', quote: QUOTE }).outcome).toBe('not shown')
  })

  it('takes a no as it is', () => {
    expect(readLink({ verdict: 'no', reason: 'The source says the reverse.' })).toMatchObject({
      outcome: 'no',
      reason: 'The source says the reverse.'
    })
  })

  it('does not judge what the judge skipped, repeated or answered unclearly', () => {
    const yes = { id: 'L1', verdict: 'yes', quote: QUOTE }
    const { ideas, links } = readJudgement(answer([], [yes, { ...yes, verdict: 'no' }]), SOURCE, SHEET)
    expect(ideas[0].outcome).toBe('not judged')
    expect(links.map((l) => l.outcome)).toEqual(['not judged', 'not judged'])
    expect(readLink({ verdict: 'partly', quote: QUOTE }).outcome).toBe('not judged')
  })

  it('judges nothing when the answer cannot be read', () => {
    for (const raw of ['', 'Sorry, I cannot do that.', '{"ideas": [ {"id": "I1", ']) {
      const { ideas, links } = readJudgement(raw, SOURCE, SHEET)
      expect([...ideas, ...links].map((i) => i.outcome)).toEqual(['not judged', 'not judged', 'not judged'])
    }
  })

  it('reads an answer wrapped in prose and a code fence', () => {
    const raw = 'Here it is:\n```json\n' + answer([], [{ id: 'l1', verdict: 'yes', quote: QUOTE }]) + '\n```'
    expect(readJudgement(raw, SOURCE, SHEET).links[0].outcome).toBe('yes')
  })
})

describe('tally and formatJudgement', () => {
  it('leaves unjudged items out of the judged count and prints every item', () => {
    const judgement = readJudgement(
      answer([{ id: 'I1', verdict: 'yes', note: 'N1', quote: 'not a passage of the source' }], [
        { id: 'L1', verdict: 'yes', quote: QUOTE }
      ]),
      SOURCE,
      SHEET
    )
    expect(tally(judgement.links)).toEqual({ yes: 1, judged: 1, asked: 2, notShown: 0 })
    expect(tally(judgement.ideas)).toEqual({ yes: 0, judged: 1, asked: 1, notShown: 1 })
    const report = formatJudgement('short', judgement)
    expect(report).toContain('- **not shown** Liberty is a condition of faction.')
    expect(report).toContain('- **yes** "Faction" depends on "Liberty"')
    expect(report).toContain('- **not judged** "Liberty" depends on "Faction"')
  })
})
