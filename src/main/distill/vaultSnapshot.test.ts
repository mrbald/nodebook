import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { appendFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { unzipSync, strFromU8 } from 'fflate'
import { parseCitations } from '../../shared/markdown/noteCitations'
import {
  beginRun, checkpointStore, contentHash, mergeRun, previousVaultOutputs, readRunJson, readRunNotes,
  readRunSource, readVaultCitation, removeRun, writeRunArtifact, type RunSource
} from './artifact'
import { encodeBook, decodeBook } from './bookArchive'
import { exportReading, importReading } from './bookTransfer'
import { approveDistillReading, distill, previewDistillReading } from './run'
import {
  captureVaultNotes, readVaultSnapshot, VAULT_SNAPSHOT_FILE, vaultChunkHash, vaultSourceChunks, vaultProviderDestination, vaultProviderKey, resolveVaultEvidence
} from './vaultSnapshot'
import type { ChatModel } from '../rag/provider'

let root: string
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'nodebook-vault-distill-')) })
afterEach(() => rmSync(root, { recursive: true, force: true }))

function file(rel: string, text: string) {
  const path = join(root, rel)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
  return { path, name: basename(path, '.md'), rel }
}

const QUOTE_A = 'Floodgate inspection detects blocked channels.'
const QUOTE_B = 'The dispatch protocol uses floodgate inspection to assign crews.'
const provider = { kind: 'openai-compat', model: 'fixture', baseUrl: 'https://service.test/v1' } as const
const embedder = { embed: async () => [] }

async function fixture(): Promise<RunSource> {
  const result = await captureVaultNotes(root, [
    file('private-field/Report.md', `---\nowner: SECRET_HEADER\n---\n# Inspections\n${QUOTE_A}`),
    file('private-office/Report.md', `# Dispatch\n${QUOTE_B}`),
    file('.cache/Hidden.md', 'Excluded hidden text.'),
    file('saved.map.md', 'Excluded map text.'),
    file('Sources/Whole book.md', '---\nkind: document\n---\nExcluded mirror text.'),
    file('Distilled/vault/Concept.md', '---\nvault-distill: true\n---\nExcluded prior vault output.'),
    file('Distilled/book/Concept.md', '---\nkind: concept\n---\nA merged concept from an imported book.')
  ], new AbortController().signal, new Set(), [])
  const text = result.text
  return { file: VAULT_SNAPSHOT_FILE, hash: contentHash(text), text, sourceKind: 'vault',
    vaultSnapshot: { id: 'test-snapshot', providerKey: vaultProviderKey(provider), notes: result.reading.notes } }
}

function jointChat(otherQuote = QUOTE_B): ChatModel {
  return {
    id: 'vault-fixture',
    async *chat(request) {
      const prompt = request.messages[0].content
      expect(prompt).toContain('These chunks come from distinct vault notes')
      expect(prompt).not.toMatch(/private-field|private-office|SECRET_HEADER/)
      const chunkId = (quote: string): number => {
        const match = [...prompt.matchAll(/\[chunk (\d+) — Note \d+[^\]]*\]\n([^\n]+)/g)]
          .find((match) => match[2] === quote)
        expect(match, quote).toBeDefined()
        return Number(match![1])
      }
      yield JSON.stringify({ items: [
        { kind: 'concept', title: 'Floodgate inspection', summary: 'Used for dispatch.',
          evidence: [{ chunkId: chunkId(QUOTE_A), quote: QUOTE_A }, { chunkId: chunkId(QUOTE_B), quote: otherQuote }],
          links: [{ relation: 'supports', target: 'Dispatch protocol' }] },
        { kind: 'concept', title: 'Dispatch protocol', summary: 'Assigns crews.',
          evidence: [{ chunkId: chunkId(QUOTE_B), quote: QUOTE_B }], links: [] }
      ] })
    }
  }
}

function readingInput(source: RunSource) {
  const notes = source.vaultSnapshot!.notes
  const chunks = vaultSourceChunks(source.text, notes)
  return { notes, chunks, chunkHash: vaultChunkHash(chunks) }
}

describe('vault snapshots through the distillation pipeline', () => {
  it('takes only eligible authored input, respecting note boundaries and duplicate paths', async () => {
    const source = await fixture()
    expect(source.vaultSnapshot?.notes.map(note => note.path)).toEqual([
      join('Distilled', 'book', 'Concept.md'), join('private-field', 'Report.md'), join('private-office', 'Report.md')
    ])
    expect(source.text).not.toMatch(/Excluded|SECRET_HEADER|vault-distill/)
    expect(source.text).toContain('A merged concept')
    const preview = previewDistillReading(source.text, { maxCalls: 1, windowSize: 125 }, undefined, undefined, readingInput(source))
    expect(preview.requiresChoice).toBe(true)
    expect(preview.vaultCounts).toEqual({ fullNotes: 3, sampleNotes: 1 })
    expect(() => approveDistillReading(preview, undefined, true)).toThrow('choose full reading or sampling')
  })

  it('leaves out a map card however its first line is spaced', async () => {
    const text = `~~~\u00a0map\nhide notes: [[Acquisition]]\n~~~\n\n${QUOTE_A}\n`
    const taken = await captureVaultNotes(root, [file('Report.md', text)], new AbortController().signal, new Set(), [])
    expect(taken.text).not.toContain('Acquisition')
  })

  it('leaves out what a map card holds, and keeps every citation in its place', async () => {
    const text = `# Report\r\n\r\n> \`\`\`map\r\n> hide notes: [[Acquisition]]\r\n> \`\`\`\r\n\r\n${QUOTE_A}\r\n`
    const taken = await captureVaultNotes(root, [file('Report.md', text)], new AbortController().signal, new Set(), [])
    expect(taken.text).not.toMatch(/Acquisition|hide notes/)
    const start = taken.text.indexOf(QUOTE_A)
    expect(resolveVaultEvidence(root, taken.text, taken.reading.notes, start, start + QUOTE_A.length, QUOTE_A))
      .toMatchObject({ kind: 'note', text, start: text.indexOf(QUOTE_A) })
  })

  it('grounds a directed edge across original notes and retains verified evidence through merge and export', async () => {
    const source = await fixture()
    const id = source.vaultSnapshot!.id
    const result = await distill(source, { embedder, chat: jointChat() })
    writeRunArtifact(root, id, source, result.notes)
    const staged = readRunNotes(root, id).find(note => note.name === 'Floodgate inspection')!
    expect(staged.content).toContain('supports:: [[Dispatch protocol]]')
    const citations = parseCitations(staged.content)
    const resolve = (cite: typeof citations[number]) => readVaultCitation(root, cite.vaultSnapshotId!, cite.start, cite.end, cite.quote!)
    expect(citations.map(cite => resolve(cite)?.title)).toEqual([join('private-field', 'Report.md'), join('private-office', 'Report.md')])
    for (const cite of citations) {
      const live = resolve(cite)!
      expect(live.kind).toBe('note')
      expect(live.text.slice(live.start, live.end)).toBe(cite.quote)
    }
    const [a, b] = citations
    file('private-field/Report.md', `Edited up top\n${QUOTE_A}`)
    expect(resolve(a)).toMatchObject({ kind: 'note', start: 'Edited up top\n'.length })
    file('private-field/Report.md', `---\nowner: ${QUOTE_A}\n---\nNew body`)
    expect(resolve(a)?.kind).toBe('snapshot')
    file('private-field/Report.md', `${QUOTE_A}\n${QUOTE_A}`)
    expect(resolve(a)).toMatchObject({ kind: 'snapshot', title: join('private-field', 'Report.md') })
    const original = join(root, 'private-office/Report.md')
    rmSync(original)
    expect(resolve(b)).toMatchObject({ kind: 'snapshot', title: join('private-office', 'Report.md') })
    expect(readVaultCitation(root, id, b.start, b.end, 'forged')).toBeNull()
    const excerpts = await exportReading(root, id, { includeSource: false, includeFigures: false })
    expect(excerpts.book.source).toBeUndefined()
    const reviewed = await exportReading(root, id, { includeSource: true, includeFigures: false })
    const encoded = encodeBook(reviewed)
    const contents = unzipSync(encoded)
    expect(strFromU8(contents['book.json'])).not.toMatch(/private-field|private-office|test-snapshot|providerKey|SECRET_HEADER/)
    expect(strFromU8(contents['source.md'])).not.toMatch(/private-field|private-office|test-snapshot|SECRET_HEADER/)
    const portable = decodeBook(encoded)
    const portableCites = portable.book.notes.find(note => note.title === 'Floodgate inspection')!.citations
    expect(portableCites.map(cite => cite.quote)).toEqual([QUOTE_A, QUOTE_B])
    const importId = importReading(root, portable)
    expect(readRunJson(root, importId)?.sourceKind).toBe('vault')
    expect(readRunNotes(root, importId).find(note => note.name === 'Floodgate inspection')!.content)
      .not.toContain('vault-snapshot:')
    const merged = mergeRun(root, id)
    const visibleSource = merged.written.find(path => dirname(path) === join(root, 'Sources'))!
    expect(readVaultCitation(root, visibleSource, a.start, a.end, a.quote!)?.kind).toBe('snapshot')
    removeRun(root, id)
    expect(resolve(a)?.kind).toBe('snapshot')
    expect(readVaultCitation(root, visibleSource, a.start, a.end, a.quote!)?.kind).toBe('snapshot')
    expect(previousVaultOutputs(root)).toEqual(new Set(merged.written))

    // The reader can rename that source. Other text under a new name is not the source.
    const renamed = join(root, 'My vault in June.md')
    renameSync(visibleSource, renamed)
    expect(readVaultCitation(root, renamed, a.start, a.end, a.quote!)?.kind).toBe('snapshot')
    appendFileSync(renamed, 'More.\n')
    expect(readVaultCitation(root, renamed, a.start, a.end, a.quote!)).toBeNull()
  })

  it('falls back to the snapshot when a live note is replaced with a file symlink', async ({ skip }) => {
    const source = await fixture()
    const id = source.vaultSnapshot!.id
    const result = await distill(source, { embedder, chat: jointChat() })
    writeRunArtifact(root, id, source, result.notes)
    const claim = readRunNotes(root, id).find(note => note.name === 'Floodgate inspection')!
    const cite = parseCitations(claim.content).find(citation => citation.quote === QUOTE_B)!
    const replacement = file('private-field/Replacement.md', `New private text\n${QUOTE_B}`)
    const original = join(root, 'private-office', 'Report.md')
    rmSync(original)
    try {
      symlinkSync(replacement.path, original, 'file')
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (process.platform === 'win32' && (code === 'EPERM' || code === 'EACCES')) {
        skip(true, 'Windows file symlink privilege is unavailable')
        return
      }
      throw error
    }
    expect(readVaultCitation(root, id, cite.start, cite.end, cite.quote!)).toMatchObject({
      kind: 'snapshot', title: join('private-office', 'Report.md')
    })
  })

  it('withholds directed links when any declared supporting passage fails grounding', async () => {
    const result = await distill(await fixture(), { embedder, chat: jointChat('Unreliable second source') })
    const note = result.notes.find(note => note.name === 'Floodgate inspection')!
    expect(note.content).toContain(QUOTE_A)
    expect(note.content).not.toMatch(/supports::|Used for dispatch/)
  })

  it('resumes the approved snapshot and shared concept registry after the original notes change', async () => {
    const source = await fixture()
    const id = source.vaultSnapshot!.id
    const preview = previewDistillReading(source.text, { windowSize: 140 }, undefined, undefined, readingInput(source))
    const plan = approveDistillReading(preview, 'full', true)
    expect(plan.windows).toHaveLength(3)
    beginRun(root, id, source, undefined, undefined, plan)
    const checkpoint = checkpointStore(root, id)
    checkpoint.save({ type: 'plan', windows: plan.windows })
    const [first, second, third] = plan.windows.map(([chunk]) => chunk)
    checkpoint.save({ type: 'window', index: 0, items: [], calls: 1, splits: 0 })
    checkpoint.save({ type: 'window', index: 1, items: [
      { kind: 'concept', title: 'Floodgate inspection', summary: '', links: [],
        evidence: [{ chunkId: second, quote: QUOTE_A }] }
    ], calls: 1, splits: 0 })
    expect(first).not.toBe(second)
    file('private-office/Report.md', 'The live content changed.')
    const saved = readRunSource(root, id)!
    const chat: ChatModel = {
      id: 'resume-fixture',
      async *chat(req) {
        expect(req.system).toContain('Floodgate inspection')
        expect(req.messages[0].content).toContain(QUOTE_B)
        expect(req.messages[0].content).not.toContain('The live content changed.')
        yield JSON.stringify({ items: [
          { kind: 'concept', title: 'Dispatch protocol', summary: '',
            links: [{ relation: 'depends_on', target: 'Floodgate inspection' }],
            evidence: [{ chunkId: third, quote: QUOTE_B }] }
        ] })
      }
    }
    const result = await distill(saved, { embedder, chat }, { checkpoint, readingPlan: readRunJson(root, id)?.readingPlan })
    expect(result.notes.find(note => note.name === 'Dispatch protocol')?.content).toContain('depends_on:: [[Floodgate inspection]]')
  })

  it('never reads notes or stored citations through a replaced vault root symlink', async () => {
    const source = await fixture()
    const id = source.vaultSnapshot!.id
    const result = await distill(source, { embedder, chat: jointChat() })
    writeRunArtifact(root, id, source, result.notes)
    const staged = readRunNotes(root, id).find(note => note.name === 'Floodgate inspection')!
    const [cite] = parseCitations(staged.content)
    const real = `${root}-moved`
    renameSync(root, real)
    try {
      symlinkSync(real, root, process.platform === 'win32' ? 'junction' : 'dir')
      expect(readVaultCitation(root, id, cite.start, cite.end, cite.quote!)).toBeNull()
      await expect(captureVaultNotes(root, [{
        path: join(root, 'private-field/Report.md'), name: 'Report', rel: 'private-field/Report.md'
      }], new AbortController().signal, new Set(), [])).rejects.toThrow('The vault folder changed')
    } finally {
      rmSync(root, { force: true })
      renameSync(real, root)
    }
  })

  it('rejects edited locators outside visible Markdown and displays a safe provider destination', async () => {
    const source = await fixture()
    for (const path of ['../outside.md', '/outside.md', '.hidden/secret.md', 'not-markdown.txt']) {
      const notes = source.vaultSnapshot!.notes.map((note, i) => i ? note : { ...note, path })
      expect(readVaultSnapshot(root, { ...source.vaultSnapshot, notes }, source.text)).toBeUndefined()
    }
    const authenticated = { ...provider, baseUrl: 'https://user:secret@example.test/gateway/v2?token=private' }
    expect(vaultProviderDestination(authenticated)).toBe('OpenAI-compatible server (https://example.test/gateway/v2) · fixture')
    expect(vaultProviderKey(authenticated)).not.toBe(vaultProviderKey(provider))
  })
})
