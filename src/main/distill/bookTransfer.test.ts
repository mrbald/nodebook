import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCanvas } from '@napi-rs/canvas'
import { strFromU8, unzipSync } from 'fflate'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { tmpdir } from 'node:os'
import { parseCitations } from '../../shared/markdown/noteCitations'
import { FOCUS_LENSES } from '../../shared/distillFocus'
import { figurePath, figureMarkdown } from '../../shared/figures'
import { harvest } from '../harvest'
import { beginRun, mergeRun, readRunNotes, runDir, writeRunArtifact } from './artifact'
import { encodeBook, decodeBook, type BookBundle } from './bookArchive'
import { cleanBookFigure } from './bookImage'
import { exportReading, importReading, readBookExchange, readingProvenance } from './bookTransfer'
import { renderDocumentNote } from './emit'
import { mergePlan } from './mergePlan'
import { resolveNoteFigures } from './noteFigures'
import { publicPromptTemplate } from './promptTemplates'

let vault: string
beforeEach(() => { vault = mkdtempSync(join(tmpdir(), 'nbbook-transfer-')) })
afterEach(() => rmSync(vault, { force: true, recursive: true }))

function fixture(): BookBundle {
  return { images: {}, book: {
    title: 'Test book', figures: [], provenance: { reading: {
      mode: 'full', plannedSteps: 1, failedSteps: 0, missingTextPages: 2,
      plannedCoverage: 1, achievedCoverage: 1
    }, stages: [], windowWeight: 600 },
    source: '😀 Quote [[Café]]',
    notes: [
      { id: 'n1', title: 'Café', kind: 'claim', links: [{ relation: 'part_of', target: 'n2' }], members: [],
        citations: [{ quote: 'Quote [[Café]]', span: [2, 16] }, { quote: 'Unverified excerpt', where: 'Page 4' }] },
      { id: 'n2', title: 'Cafe\u0301', kind: 'theme', links: [], members: ['n1'], citations: [] }
    ],
    bodies: { n1: '# A real heading\n\nSee [[n2]].\n\n```md\nx:: y\n```\n\n> Quote [[Café]]', n2: 'Theme prose.' }
  } }
}

describe('portable staged books', () => {
  it('preserves prompt identities across an offline import and re-export with a long run history', async () => {
    const input = fixture()
    input.book.provenance.stages = Array.from({ length: 1800 }, (_, i) => ({
      attempt: i + 1, stage: 'extraction', appVersion: '0.2.1', pipelineVersion: 1,
      templateVersion: i % 2 ? 2 : 1, template: publicPromptTemplate('extraction', i % 2 ? 2 : 1),
      provider: 'codex-cli', model: 'gpt-6.2-sol', execution: 'hosted'
    }))
    const first = decodeBook(encodeBook(input))
    expect(Buffer.byteLength(JSON.stringify(first.book.provenance))).toBeGreaterThan(2 * 1024 * 1024)
    const id = importReading(vault, first)
    const stored = JSON.parse(readFileSync(join(runDir(vault, id), 'exchange.json'), 'utf8')).provenance.stages
    expect(stored[0].template).toBeUndefined()
    expect(stored[0].templateSha256).toBe(first.book.provenance.stages[0].template?.sha256)
    const reopened = await exportReading(vault, id, { includeSource: false, includeFigures: false })
    const stages = decodeBook(encodeBook(reopened)).book.provenance.stages
    expect(stages).toHaveLength(1800)
    expect(new Set(stages.map(row => row.template?.sha256)).size).toBe(2)
    expect(stages.map(row => row.template?.sha256)).toEqual(first.book.provenance.stages.map(row => row.template?.sha256))
  })

  it('uses portable basenames without changing displayed titles', () => {
    const input = fixture()
    input.book.title = 'LPT1'
    input.book.notes[0].title = '.Visible'
    input.book.notes[1].title = 'CON'
    const id = importReading(vault, decodeBook(encodeBook(input)))
    const notes = readRunNotes(vault, id)
    expect(notes.map((note) => note.name)).toEqual(['Note CON', 'Note LPT1', 'Visible'])
    expect(notes[0].content).toContain('# CON')
    expect(notes[2].content).toContain('# .Visible')
    expect(readBookExchange(vault, id)?.title).toBe('LPT1')
  })

  it('allocates distinct normalized names, preserves prose and resolves UTF-16 citations after merge', async () => {
    const input = fixture()
    const id = importReading(vault, decodeBook(encodeBook(input)))
    const notes = readRunNotes(vault, id)
    const claim = notes.find((note) => note.name === 'Café')!
    const theme = notes.find((note) => note.name === '2 Café')!
    const document = notes.find((note) => note.name === 'Test book')!
    expect(notes.map((note) => note.name)).toEqual(['2 Café', 'Café', 'Test book'])
    expect(claim.content).toContain('# A real heading')
    expect(claim.content).toContain('```md\nx:: y\n```')
    expect(claim.content).toContain('See [[2 Café]].')
    expect(theme.content).toContain('- Café')
    const [cite, excerpt] = parseCitations(claim.content)
    expect(document.content.slice(cite.start, cite.end)).toBe(input.book.notes[0].citations[0].quote)
    expect(excerpt).toMatchObject({ quoteOnly: true, where: 'Page 4' })
    const exported = await exportReading(vault, id, { includeSource: true, includeFigures: false })
    expect(exported.book).toEqual(input.book)

    const proposed = mergePlan([claim, theme], { names: new Set(['Cafe\u0301']), hashByName: new Map() }, input.book.title)
    const result = mergeRun(vault, id, proposed)
    const mergedClaim = readFileSync(result.written.find((path) => path.endsWith('Café (Test book).md'))!, 'utf8')
    expect(parseCitations(mergedClaim)[0].quote).toBe(cite.quote)
    expect(mergedClaim).toContain('> Quote [[Café]]')
  })

  it('keeps a field in the text of a book from becoming a property, in any alphabet', () => {
    const input = fixture()
    input.book.bodies.n2 = 'status:: draft\nдата:: 1815\nétat:: prêt\nпроект::\u00a0[[n1]]\n[[x|тема]]:: [[n1]]\n\nCode:\n\n    год:: 1815\n'
    const notes = readRunNotes(vault, importReading(vault, decodeBook(encodeBook(input))))
    const theme = notes.find((note) => note.name === '2 Café')!
    expect(theme.content).toContain('status\\:: draft\nдата\\:: 1815\nétat\\:: prêt\nпроект\\::\u00a0[[Café]]\nтема\\:: [[Café]]')
    expect(theme.content).toContain('\n    год:: 1815')
    expect(harvest('/v/T.md', theme.content).triples.map(({ relation }) => relation)).not.toContain('тема')
  })

  it('removes local headers and turns positions into exact code point spans', async () => {
    const image = `[![Figure](figures/${'a'.repeat(64)}.png)](file:///Users/private-person/linked.png)`
    const text = `---\nowner: /Users/private-person\n---\n\n${image}😀 Quote here.`
    const source = { file: 'Original.md', text, originalPath: '/Users/private-person/secret.md' }
    beginRun(vault, 'native', source, { endpoint: 'private.example' }, 'Private focus')
    const start = renderDocumentNote(source).citeOffset + text.indexOf('Quote')
    const content = [
      '---', 'kind: claim', 'source: Original', 'private: /Users/private-person', 'cite:',
      '  - chunk: 0', `    span: ${start}-${start + 10}`, '    quote: "Quote here"', '---',
      '', '# Claim', '', 'source:: [[Original]]', '', 'Context.'
    ].join('\n')
    writeRunArtifact(vault, 'native', source, [{ name: 'Claim', fileName: 'Claim.md', content }])
    const result = await exportReading(vault, 'native', { title: 'Reviewed title', includeSource: true, includeFigures: false })
    expect(result.book.source).toBe('😀 Quote here.')
    expect(result.book.notes[0].citations).toEqual([{ quote: 'Quote here', span: [2, 12] }])
    expect(JSON.stringify(result)).not.toMatch(/private-person|private\.example|Private focus|Original/)
  })

  it('shares the exact custom focus only when chosen for each export', async () => {
    const source = { file: 'Book.md', text: 'Public words.' }
    const focus = 'A private focus with “exact” punctuation'
    const options = { includeSource: false, includeFigures: false }
    beginRun(vault, 'native', source, undefined, focus)
    writeRunArtifact(vault, 'native', source, [])
    expect(readingProvenance(vault, 'native').focus).toEqual({ kind: 'custom', text: focus })
    const draft = await exportReading(vault, 'native', options)
    expect(draft.canIncludeFocus).toBe(true)
    const hiddenBytes = encodeBook(draft)
    expect(strFromU8(unzipSync(hiddenBytes)['manifest.json'])).not.toContain(focus)
    const hidden = decodeBook(hiddenBytes)
    expect(hidden.book.provenance.focus).toEqual({ kind: 'custom' })
    expect(JSON.stringify(hidden)).not.toContain(focus)
    const approved = decodeBook(encodeBook(await exportReading(vault, 'native', { ...options, includeFocus: true })))
    expect(approved.book.provenance.focus).toEqual({ kind: 'custom', text: focus })
    const imported = importReading(vault, approved)
    expect(readingProvenance(vault, imported).focus).toEqual({ kind: 'custom', text: focus })
    const hiddenAgain = decodeBook(encodeBook(await exportReading(vault, imported, options)))
    expect(hiddenAgain.book.provenance.focus).toEqual({ kind: 'custom' })
    expect(JSON.stringify(hiddenAgain)).not.toContain(focus)
    const approvedAgain = await exportReading(vault, imported, { ...options, includeFocus: true })
    expect(approvedAgain.book.provenance.focus).toEqual({ kind: 'custom', text: focus })

    const withoutText = importReading(vault, hidden)
    const unavailable = await exportReading(vault, withoutText, { ...options, includeFocus: true })
    expect(unavailable.canIncludeFocus).toBe(false)
    expect(unavailable.book.provenance.focus).toEqual({ kind: 'custom' })
  })

  it('records general and built-in focus, leaving older missing focus unknown', async () => {
    const source = { file: 'Book.md', text: 'Public words.' }
    const options = { includeSource: false, includeFigures: false }
    writeRunArtifact(vault, 'general', source, [])
    expect((await exportReading(vault, 'general', options)).book.provenance.focus).toEqual({ kind: 'general' })
    writeRunArtifact(vault, 'preset', source, [], undefined, undefined, FOCUS_LENSES[0].value)
    expect((await exportReading(vault, 'preset', options)).book.provenance.focus).toEqual({ kind: 'preset', preset: 'arguments', text: FOCUS_LENSES[0].value })
    const path = join(runDir(vault, 'general'), 'run.json')
    const old = JSON.parse(readFileSync(path, 'utf8'))
    delete old.generalReading
    writeFileSync(path, JSON.stringify(old))
    expect((await exportReading(vault, 'general', options)).book.provenance.focus).toBeUndefined()
  })

  it('keeps excerpts offline, gives pictures a gallery and preserves linked pictures on merge', async () => {
    const bundle = fixture()
    delete bundle.book.source
    const picture = await cleanBookFigure(await createCanvas(2, 2).encode('png'))
    const ref = { id: picture.id, ext: picture.ext, label: 'One', location: 'Page 1' }
    bundle.book.figures = [ref, { ...ref, label: 'Repeat', location: 'Page 3' }]
    bundle.images[picture.id] = picture.bytes
    bundle.book.bodies.n1 = figureMarkdown(ref)
    const id = importReading(vault, decodeBook(encodeBook(bundle)))
    const staged = readRunNotes(vault, id)
    const exchange = readBookExchange(vault, id)
    expect(exchange).toMatchObject({ hasSource: false, gallery: 'Test book' })
    const document = staged.find((note) => note.name === exchange?.gallery)!
    expect(document.content).toContain('Source text was omitted')
    expect(document.content).toContain('![Repeat]')
    const claim = staged.find((note) => note.name === 'Café')!
    expect(parseCitations(claim.content).every((cite) => cite.quoteOnly && !cite.source)).toBe(true)
    expect(harvest('2 Café.md', staged[0].content).triples)
      .toContainEqual({ subject: '2 Café', relation: 'source', object: 'Test book' })
    expect(await resolveNoteFigures(vault, join(runDir(vault, id), 'notes', 'Café.md'), id)).toEqual(bundle.book.figures)
    const result = mergeRun(vault, id)
    const claimPath = result.written.find((path) => basename(path) === 'Café.md')!
    expect(existsSync(join(vault, 'Distilled', id, figurePath(ref)))).toBe(true)
    expect(await resolveNoteFigures(vault, claimPath)).toEqual(bundle.book.figures)
    await expect(exportReading(vault, id, { includeSource: true, includeFigures: true })).rejects.toThrow('no saved source')
    const replay = await exportReading(vault, id, { includeSource: false, includeFigures: true })
    expect(replay.book.source).toBeUndefined()
    expect(replay.book.figures).toEqual(bundle.book.figures)
    expect(replay.book.notes[0].citations).toEqual([
      { quote: 'Quote [[Café]]' }, { quote: 'Unverified excerpt', where: 'Page 4' }
    ])
  })
})
