import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseCitations } from '../../shared/markdown/noteCitations'
import { RESEARCH_CANCELLED, RESEARCH_MODEL, RESEARCH_SCOPE_LIMIT, type ResearchRequest } from '../../shared/research'
import { checkVaultRoot } from '../paths'
import { harvest } from '../harvest'
import { convertSavedResponse } from './capture'
import { ResearchCommands } from './commands'
import { isResearchPage, publishResearch } from './publish'
import { type ResearchDependencies } from './run'

const requestedUrl = 'https://www.example.org/start'
const finalUrl = 'https://www.example.org/fees'
const capturedAt = '2026-11-01T10:00:00.000Z'
const quote = 'Coût vérifié 💶 de 0,40 %.'

// An inline saved response intentionally contains both graph syntax and a fence
// the publisher must not let terminate the literal source block.
const raw = Buffer.from(`<!DOCTYPE html><title>../ Coûts 🙂 [[FalseTitle]]</title>
<h1>Frais</h1><p>Préambule 🙂</p><p>${quote}</p>
<p>~~~~~</p><p>[[FalseSource]]</p><p>related:: [[FalseField]]</p>`)
const request: ResearchRequest = { topic: '../ 🗂 Coûts [gestion] /', branchMode: 'choose', scope: '  Europe  ' }
const branch = 'Frais [[FalseBranch]]'
const claim = 'Le taux est 0,40 %. [[FalseClaim]]'
const progress = vi.fn()

function adapters(overrides: Partial<ResearchDependencies> = {}): ResearchDependencies {
  return {
    async discover() { return { branches: [branch], urls: [requestedUrl] } },
    async capture(url) {
      return convertSavedResponse({ requestedUrl: url, url: finalUrl, raw, contentType: 'text/html; charset=utf-8', capturedAt })
    },
    async synthesize() { return { findings: [{ branch, claim, sourceIndex: 0, quote }], gaps: ['External charges unknown.'] } },
    ...overrides
  }
}

describe('ResearchCommands in a vault', () => {
  let workspace: string
  let root: string
  beforeEach(() => {
    workspace = mkdtempSync(join(realpathSync(tmpdir()), 'nodebook-research-'))
    root = join(workspace, 'vault')
    mkdirSync(root)
    progress.mockClear()
  })
  afterEach(() => { rmSync(workspace, { recursive: true, force: true }) })

  it('writes nothing until the matching preview is saved and preserves evidence on save', async () => {
    const commands = new ResearchCommands(root, adapters())
    const id = randomUUID()
    const preview = await commands.run(id, request, progress)
    expect(preview).toMatchObject({ id, sources: [{ url: finalUrl, title: '../ Coûts 🙂 [[FalseTitle]]' }] })
    expect(preview.findings).toHaveLength(1)
    expect(progress).toHaveBeenLastCalledWith({ phase: 'synthesizing', done: 1, total: 1 })
    expect(readdirSync(root)).toEqual([])
    expect(() => commands.save(randomUUID())).toThrow(/preview/)

    const overviewPath = commands.save(id)
    const folder = dirname(overviewPath)
    expect(folder).toBe(join(root, 'Research', `Coûts gestion - ${id}`))
    expect(commands.hasWork).toBe(false)
    expect(commands.save(id)).toBe(overviewPath)
    expect(readdirSync(join(root, 'Research'))).toEqual([basename(folder)])
    expect(readdirSync(folder).sort()).toEqual([
      '.sources', 'Finding 1 - Le taux est 0 40 FalseClaim.md', 'Overview.md', 'Source 1 - Coûts FalseTitle.md'
    ])
    // Revisit leaves these pages out. A note of the same name elsewhere is the reader's.
    expect(isResearchPage(overviewPath)).toBe(true)
    expect(isResearchPage(join(folder, 'overview.md'))).toBe(true)
    expect(isResearchPage(join(folder, 'My notes.md'))).toBe(false)
    expect(isResearchPage(join(root, 'Overview.md'))).toBe(false)
    const manifest = JSON.parse(readFileSync(join(folder, '.sources', 'manifest.json'), 'utf8'))
    expect(manifest).toMatchObject({
      version: 1, provider: 'codex-cli', requestedModel: RESEARCH_MODEL,
      request: { ...request, scope: 'Europe' },
      gaps: preview.gaps, findings: preview.findings,
      sources: [{
        requestedUrl, url: finalUrl, capturedAt, mime: 'text/html', contentType: 'text/html; charset=utf-8',
        original: '.sources/1.bin', sha256: createHash('sha256').update(raw).digest('hex')
      }]
    })
    expect(readFileSync(join(folder, manifest.sources[0].original))).toEqual(raw)
    const findingPath = join(folder, 'Finding 1 - Le taux est 0 40 FalseClaim.md')
    const findingContent = readFileSync(findingPath, 'utf8')
    const [citation] = parseCitations(findingContent)
    const sourcePath = join(folder, `${citation.source}.md`)
    const sourceContent = readFileSync(sourcePath, 'utf8')
    expect(sourceContent).toContain('~~~~~~text\n')
    expect(sourceContent).toContain('\n~~~~~\n')
    expect(sourceContent).toContain('\n[[FalseSource]]\n')
    expect(citation).toMatchObject({ quote, where: '../ Coûts 🙂 [[FalseTitle]]' })
    expect(citation.start).toBe(sourceContent.indexOf(quote))
    expect(sourceContent.slice(citation.start, citation.end)).toBe(quote)
    expect(harvest(sourcePath, sourceContent).triples).toEqual([])
    expect(harvest(findingPath, findingContent).triples.map(({ object }) => object)).toEqual([citation.source])
    const overviewEdges = harvest(overviewPath, readFileSync(overviewPath, 'utf8')).triples
    expect(overviewEdges.map(({ object }) => object)).toEqual([
      'Finding 1 - Le taux est 0 40 FalseClaim', 'Source 1 - Coûts FalseTitle'
    ])
  })

  it('preserves raw CRLF and CR while recording LF-based source spans', async () => {
    const raw = Buffer.from(`Header 🙂\r\nSection\r${quote}\r\n`)
    const capture: ResearchDependencies['capture'] = async url => convertSavedResponse({
      requestedUrl: url, url: finalUrl, raw, contentType: 'text/plain', capturedAt
    })
    const commands = new ResearchCommands(root, adapters({ capture }))
    const id = randomUUID()
    await commands.run(id, request, progress)
    const folder = dirname(commands.save(id))
    const [citation] = parseCitations(readFileSync(join(folder, 'Finding 1 - Le taux est 0 40 FalseClaim.md'), 'utf8'))
    const note = readFileSync(join(folder, citation.source + '.md'), 'utf8')
    expect(note).toContain(`Header 🙂\nSection\n${quote}\n`)
    expect(note).not.toContain('\r')
    expect(note.slice(citation.start, citation.end)).toBe(quote)
    expect(readFileSync(join(folder, '.sources', '1.bin'))).toEqual(raw)
  })

  it('saves a navigable broad comparison and preserves the original scope on a follow-up', async () => {
    const a = 'Paper records'
    const b = 'Electronic records'
    const missing = 'Microfilm'
    const question = 'What does access cost?'
    const dependencies = adapters({
      async plan() { return { branches: [a, b, missing], dimensions: [question] } },
      async discoverBranch(_request, label) { return { urls: label === missing ? [] : [requestedUrl] } },
      async synthesize(_request, [label]) {
        return { findings: [{ branch: label, aspect: question, claim: `${label} fee.`, sourceIndex: 0, quote }] }
      }
    })
    const commands = new ResearchCommands(root, dependencies)
    const id = randomUUID()
    const preview = await commands.run(id, { ...request, branchMode: 'all' }, progress)
    expect(preview.coverage).toEqual({ covered: [a, b], uncovered: [missing], deferred: [] })
    const path = commands.save(id)
    const folder = dirname(path)
    const pages = readdirSync(folder)
    const comparisons = pages.filter(name => name.startsWith('Compare '))
    const branches = pages.filter(name => name.startsWith('Branch '))
    expect(comparisons).toHaveLength(1)
    expect(branches).toHaveLength(2)
    expect(readFileSync(path, 'utf8')).toContain('Evidence for 2 of 3 planned branches.')
    expect(readFileSync(join(folder, comparisons[0]), 'utf8')).toContain('## Electronic records')
    expect(pages.some(name => name.includes(missing))).toBe(false)
    const saved = JSON.parse(readFileSync(join(folder, '.sources', 'manifest.json'), 'utf8'))
    expect(saved.coverage).toEqual(preview.coverage)
    for (const page of [...comparisons, ...branches]) {
      for (const match of readFileSync(join(folder, page), 'utf8').matchAll(/\[\[([^\]]+)\]\]/g)) {
        expect(pages).toContain(match[1] + '.md')
      }
    }
    const follow = randomUUID()
    const discover = vi.spyOn(dependencies, 'discover')
    await commands.run(follow, { ...request, branch: missing }, progress)
    expect(discover.mock.calls[0][0]).toMatchObject({ topic: request.topic, scope: 'Europe', branch: missing })
    expect(commands.save(follow)).not.toBe(path)
    expect(readFileSync(path, 'utf8')).toContain('Evidence for 2 of 3 planned branches.')
  })

  it('blocks out-of-scope destinations and replaced vaults', async () => {
    const id = randomUUID()
    const commands = new ResearchCommands(root, adapters())
    const outside = join(workspace, 'outside')
    mkdirSync(outside)
    await commands.run(id, request, progress)
    symlinkSync(outside, join(root, 'Research'), 'dir')
    expect(() => commands.save(id)).toThrow(/inside this vault/)
    expect(readdirSync(outside)).toEqual([])
    expect(commands.hasWork).toBe(true)
    rmSync(join(root, 'Research'))
    renameSync(root, join(workspace, 'old-vault'))
    mkdirSync(root)
    expect(() => commands.save(id)).toThrow(/vault folder changed/)
    expect(readdirSync(root)).toEqual([])
  })

  it('rejects oversized scope before discovery and does not write when captures fail', async () => {
    const capture = vi.fn().mockRejectedValue(new Error('offline capture failure'))
    const dependencies = adapters({ capture })
    const discover = vi.spyOn(dependencies, 'discover')
    const synthesize = vi.spyOn(dependencies, 'synthesize')
    const commands = new ResearchCommands(root, dependencies)
    const id = randomUUID()
    await expect(commands.run(id, { ...request, scope: 'a'.repeat(RESEARCH_SCOPE_LIMIT + 1) }, progress)).rejects.toThrow()
    expect(discover).not.toHaveBeenCalled()
    await expect(commands.run(id, request, progress)).rejects.toThrow(/No public sources/)
    expect(synthesize).not.toHaveBeenCalled()
    expect(() => commands.save(id)).toThrow(/preview/)
    expect(readdirSync(root)).toEqual([])
  })

  it('cancels the active ID, allows retry, and rejects discarded approvals', async () => {
    const id = randomUUID()
    const dependencies = adapters()
    const commands = new ResearchCommands(root, adapters({
      capture: vi.fn<ResearchDependencies['capture']>()
        .mockImplementationOnce(async (url, signal) => {
          commands.cancel(randomUUID())
          expect(signal.aborted).toBe(false)
          commands.cancel(id)
          return dependencies.capture(url, signal)
        })
        .mockImplementation(dependencies.capture)
    }))
    await expect(commands.run(id, request, progress)).rejects.toThrow(RESEARCH_CANCELLED)
    expect(commands.hasWork).toBe(false)
    await commands.run(id, request, progress)
    commands.discard(id)
    const retry = randomUUID()
    await commands.run(retry, request, progress)
    expect(() => commands.save(id)).toThrow(/preview/)
    expect(readdirSync(root)).toEqual([])
    expect(commands.save(retry)).toMatch(/Overview\.md$/)
  })

  it('invalidates pending approvals on close and aborts in-flight work', async () => {
    const approved = new ResearchCommands(root, adapters())
    const id = randomUUID()
    await approved.run(id, request, progress)
    approved.close()
    expect(() => approved.save(id)).toThrow(/vault closed/)
    const running = new ResearchCommands(root, adapters({
      async discover(_request, signal) {
        running.close()
        signal.throwIfAborted()
      }
    }))
    await expect(running.run(id, request, progress)).rejects.toThrow(RESEARCH_CANCELLED)
    expect(running.hasWork).toBe(false)
    expect(readdirSync(root)).toEqual([])
  })

  it('removes a staged draft when publication rejects an invalid citation', async () => {
    const source = await adapters().capture(requestedUrl, new AbortController().signal)
    expect(() => publishResearch(root, checkVaultRoot(root), randomUUID(), request, {
      sources: [source], findings: [{ branch, claim, sourceIndex: 0, quote, start: 0, end: quote.length }], gaps: []
    })).toThrow(/no longer matches/)
    expect(readdirSync(join(root, 'Research'))).toEqual([])
  })
})
