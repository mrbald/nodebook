import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { parseCitations } from '../../shared/markdown/noteCitations'
import type { DistillProgress } from '../../shared/types'
import type { ChatModel, ProviderConfig } from '../rag/provider'
import { checkpointStore, readRunJson, readRunNotes, readVaultCitation, runDir } from './artifact'
import { DistillCommands } from './commands'
import { StagedRunStore } from './staged'

// Vitest does not apply the desktop bundler's worker import transform.
vi.mock('../vaultThemes.worker?nodeWorker', () => ({ default: vi.fn() }))

const quotes = [
  'The bearing rests on plate A.',
  'The bearing rests on plate B.',
  'The bearing rests on plate C.',
  'The bearing rests on plate D.'
]
const files = quotes.map((_, index) => `Inspection ${index}.md`)
const note = (quote: string): string => `# Inspection\r\n\r\n${quote}\r\n`
const approvedProvider: ProviderConfig = {
  kind: 'openai-compat',
  model: 'inspection-model',
  baseUrl: 'https://inspection.invalid/v1'
}

function latch(): { reached: Promise<void>; release: () => void } {
  let release!: () => void
  const reached = new Promise<void>((resolve) => { release = resolve })
  return { reached, release }
}

describe('vault distillation commands in Node', () => {
  let root: string
  let provider: ProviderConfig
  let budget: { inputBudget: number; windowSize: number; maxCalls: number }
  let services: DistillCommands[]
  let stores: StagedRunStore[]
  let requests: { chunks: number[]; prompt: string }[]
  let progress: (runId: string, event: DistillProgress) => void
  let beforeReply: (signal?: AbortSignal) => void | Promise<void>
  const probe = vi.fn<NonNullable<ChatModel['probe']>>()
  const makeChat = vi.fn((config: ProviderConfig): ChatModel => ({
    id: config.model ?? 'inspection-model',
    probe,
    async *chat({ messages, signal }) {
      const prompt = messages.map(({ content }) => content).join('\n')
      const passages = [...prompt.matchAll(/\[chunk (\d+)[^\]]*\]\n([\s\S]*?)(?=\[chunk |$)/g)]
      requests.push({ chunks: passages.map(([, id]) => Number(id)), prompt })
      const items = passages.flatMap(([, id, passage]) => quotes.flatMap((quote, index) =>
        passage.includes(quote) ? [{
          kind: 'claim',
          title: `Bearing inspection ${index}`,
          summary: quote,
          evidence: [{ chunkId: Number(id), quote }],
          links: []
        }] : []
      ))
      await beforeReply(signal)
      yield JSON.stringify({ items })
    }
  }))
  const makeEmbedder = vi.fn(() => ({
    embed: async (inputs: string[]) => inputs.map(() => new Float32Array([1, 0]))
  }))

  function open(): DistillCommands {
    const store = new StagedRunStore(root)
    stores.push(store)
    const service = new DistillCommands(root, {
      chatConfig: () => provider,
      budget: () => budget,
      version: 'test',
      embedModel: () => 'test-embedder',
      makeChat,
      makeEmbedder,
      vaultTriples: () => [],
      vaultAliases: () => [],
      publishRun: (_root, ...args) => store.create(...args),
      onProgress: (runId, event) => progress(runId, event)
    })
    services.push(service)
    return service
  }

  async function canonicalContents(): Promise<Record<string, string>> {
    const names = (await readdir(root)).filter((name) => name !== '.distill').sort()
    const entries = await Promise.all(names.map(async (name) =>
      [name, await readFile(join(root, name), 'utf8')] as const))
    return Object.fromEntries(entries)
  }

  beforeEach(async () => {
    root = await mkdtemp(join(await realpath(tmpdir()), 'nodebook-distill-commands-'))
    await Promise.all(files.map((file, index) => writeFile(join(root, file), note(quotes[index]))))
    provider = { ...approvedProvider }
    budget = { inputBudget: 6000, windowSize: 100, maxCalls: 2 }
    services = []
    stores = []
    requests = []
    progress = () => undefined
    beforeReply = () => undefined
    probe.mockReset().mockResolvedValue(undefined)
    makeChat.mockClear()
    makeEmbedder.mockClear()
  })

  afterEach(async () => {
    try {
      await Promise.all(services.map((service) => service.close()))
    } finally {
      for (const store of stores) store.close()
      await rm(root, { recursive: true, force: true })
    }
  })

  it('lists the announced content-note count for a themed reading and retains legacy totals', async () => {
    const service = open()
    for (const [id, stats] of [['Themed', { notes: 447 }], ['Legacy', undefined]] as const) {
      const dir = runDir(root, id)
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, 'meta.json'), JSON.stringify({ source: 'Book.txt', notes: 463, stats }))
    }
    expect(service.listRuns().map(({ id, notes }) => [id, notes])).toEqual([['Legacy', 463], ['Themed', 447]])
  })

  it('previews locally and rejects stale, altered, or unapproved choices before contacting a model', async () => {
    const service = open()
    const canonical = await canonicalContents()
    const { id } = await service.pickVault()
    const first = await service.estimate(id)
    // A host can update its settings object in place while the preview is open.
    budget.maxCalls = 100
    const asked = 'Inspect bearing plates'
    const reviewed = await service.estimate(id, { focus: asked, fromPreparedId: first.preparedId })
    expect(reviewed).toMatchObject({
      chunks: 4, requiresChoice: true, maxCalls: 2,
      full: { calls: 4, coverage: 1 }, sample: { calls: 2, coverage: 0.5 },
      vault: { notes: 4, fullNotes: 4, sampleNotes: 2, destination: 'OpenAI-compatible server (https://inspection.invalid/v1) · inspection-model' }
    })
    await expect(service.run(id, { focus: asked, preparedId: first.preparedId, readingMode: 'sample' })).rejects.toThrow(/preview changed/i)
    await expect(service.run(id, { focus: 'Different focus', preparedId: reviewed.preparedId, readingMode: 'sample' })).rejects.toThrow(/preview changed/i)
    await expect(service.run(id, { focus: asked })).rejects.toThrow(/preview changed/i)
    await expect(service.run(id, { focus: asked, preparedId: reviewed.preparedId })).rejects.toThrow(/choose full reading or sampling/i)

    provider = { ...provider, baseUrl: 'https://replacement.invalid/v1' }
    await expect(service.run(id, { focus: asked, preparedId: reviewed.preparedId, readingMode: 'sample' })).rejects.toThrow(/current chat settings/i)
    provider = { ...approvedProvider }

    const alternative = service.pickDocument(join(root, files[0]))
    const alternativeReview = await service.estimate(alternative.id, { focus: asked })
    await expect(service.run(alternative.id, { focus: asked, preparedId: reviewed.preparedId, readingMode: 'sample' })).rejects.toThrow(/preview changed/i)

    expect(makeChat).not.toHaveBeenCalled()
    expect(probe).not.toHaveBeenCalled()
    expect(makeEmbedder).not.toHaveBeenCalled()
    expect(requests).toEqual([])
    expect(service.listRuns()).toEqual([])
    expect((await readdir(root)).sort()).toEqual(files)
    expect(await canonicalContents()).toEqual(canonical)

    await service.close()
    await expect(service.run(alternative.id, { focus: asked, preparedId: alternativeReview.preparedId, readingMode: 'sample' })).rejects.toThrow(/vault closed/i)
    expect(makeChat).not.toHaveBeenCalled()
    expect((await readdir(root)).sort()).toEqual(files)
  })

  it('resumes the saved sample at the next unfinished window and stages citations against the approved snapshot', async () => {
    const service = open()
    const { id } = await service.pickVault()
    const asked = 'Inspect bearing plates'
    const reviewed = await service.estimate(id, { focus: asked })

    // Even the first attempt must read the reviewed text and windows.
    await writeFile(join(root, files[1]), note('The plate B measurement was withdrawn.'))
    budget = { inputBudget: 16_000, windowSize: 8_000, maxCalls: 100 }
    let runId = ''
    progress = (currentId, event) => {
      if (event.phase === 'extracting' && event.done === 1) {
        runId = currentId
        service.cancel(currentId)
      }
    }
    const paused = service.run(id, { focus: asked, preparedId: reviewed.preparedId, readingMode: 'sample' })
    await Promise.all([
      expect(paused).rejects.toThrow(/abort|cancel/i),
      expect(service.run(id, { focus: asked, preparedId: reviewed.preparedId, readingMode: 'sample' })).rejects.toThrow(/already in progress/i)
    ])
    expect(runId).not.toBe('')
    expect(service.activeRunId).toBeFalsy()
    expect(service.listRuns()).toMatchObject([{ id: runId, unfinished: true, notes: 0 }])
    expect(requests.map(({ chunks }) => chunks)).toEqual([[1]])
    expect(requests[0].prompt).toContain(quotes[1])
    expect(makeChat).toHaveBeenCalledTimes(1)
    expect(probe).toHaveBeenCalledTimes(1)

    const checkpoint = checkpointStore(root, runId)
    const confirmed = checkpoint.load()!
    expect(confirmed.plan).toEqual([[1], [3]])
    expect([...confirmed.done.keys()]).toEqual([0])
    expect(confirmed.done.get(0)).toMatchObject({ calls: 1, failed: false, groups: [{ ids: [1], ok: true }] })
    const run = readRunJson(root, runId)
    expect(run).toMatchObject({
      focus: asked, sourceKind: 'vault',
      readingPlan: { mode: 'sample', windows: [[1], [3]], coverage: reviewed.sample.coverage, windowWeight: 100 },
      settings: { provider: approvedProvider.kind, model: approvedProvider.model }
    })
    const durableRun = await readFile(join(runDir(root, runId), 'run.json'), 'utf8')
    await service.close()

    await writeFile(join(root, files[3]), note('The plate D measurement was withdrawn.'))
    const canonical = await canonicalContents()
    const reopened = open()
    provider = { ...approvedProvider, model: 'different-model' }
    await expect(reopened.resume(runId)).rejects.toThrow(/restore the settings approved/i)
    expect(makeChat).toHaveBeenCalledTimes(1)
    expect(probe).toHaveBeenCalledTimes(1)
    expect(checkpoint.load()).toEqual(confirmed)

    progress = () => undefined
    provider = { ...approvedProvider }
    const finished = await reopened.resume(runId)
    expect(finished).toMatchObject({
      runId,
      sourceName: 'Vault snapshot',
      stats: { calls: 2, windows: 2, coverage: reviewed.sample.coverage, notes: 2 },
      reading: {
        mode: 'sample', plannedSteps: 2, failedSteps: 0,
        plannedCoverage: reviewed.sample.coverage, achievedCoverage: reviewed.sample.coverage
      }
    })
    expect(requests.map(({ chunks }) => chunks)).toEqual([[1], [3]])
    expect(requests[1].prompt).toContain(quotes[3])
    expect(requests.map(({ prompt }) => prompt).join('\n')).not.toContain('withdrawn')
    expect(makeChat).toHaveBeenCalledTimes(2)
    for (const [config] of makeChat.mock.calls) {
      expect(config).toMatchObject({ ...approvedProvider, vaultInput: true })
    }
    expect(probe).toHaveBeenCalledTimes(2)
    expect(checkpoint.load()).toBeNull()
    expect(await readFile(join(runDir(root, runId), 'run.json'), 'utf8')).toBe(durableRun)
    expect(reopened.listRuns()).toMatchObject([{ id: runId, unfinished: false, merged: false, notes: 2, reading: finished.reading }])

    const stagedRows = stores.at(-1)!.rows(runId).files
    const stagedPaths = [1, 3].map((index) => join(runDir(root, runId), 'notes', `Bearing inspection ${index}.md`))
    expect(stagedRows.map(({ path }) => path)).toEqual(expect.arrayContaining(stagedPaths))
    const stagedCitations = readRunNotes(root, runId).flatMap(({ content }) => parseCitations(content))
    expect(stagedCitations.map(({ quote }) => quote).sort()).toEqual([quotes[1], quotes[3]])
    for (const index of [1, 3]) {
      const citation = stagedCitations.find(({ quote }) => quote === quotes[index])!
      expect(citation).toMatchObject({ vaultSnapshotId: runId, chunk: index })
      const source = readVaultCitation(root, runId, citation.start, citation.end, quotes[index])
      expect(source).toMatchObject({ kind: 'snapshot', title: files[index] })
      expect(source?.text.slice(source.start, source.end)).toBe(quotes[index])
    }
    expect(await canonicalContents()).toEqual(canonical)
  })

  it('allows only one active start or resume across command instances for a vault', async () => {
    const owner = open()
    const competing = open()
    const firstPick = await owner.pickVault()
    const firstReview = await owner.estimate(firstPick.id)
    const secondPick = await competing.pickVault()
    const secondReview = await competing.estimate(secondPick.id)

    const arrived = latch()
    const reply = latch()
    beforeReply = () => {
      beforeReply = () => undefined
      arrived.release()
      return reply.reached
    }
    progress = (runId, event) => {
      if (event.phase === 'extracting' && event.done === 1) owner.cancel(runId)
    }
    const initial = owner.run(firstPick.id, { preparedId: firstReview.preparedId, readingMode: 'sample' })
    const paused = expect(initial).rejects.toThrow(/abort|cancel/i)
    try {
      await Promise.race([arrived.reached, initial])
      const runId = owner.activeRunId!
      expect(runId).toBeTruthy()
      await expect(competing.run(secondPick.id, { preparedId: secondReview.preparedId, readingMode: 'sample' }))
        .rejects.toThrow(/already in progress/i)
      await expect(competing.resume(runId)).rejects.toThrow(/already in progress/i)
      expect(requests.map(({ chunks }) => chunks)).toEqual([[1]])
      expect(checkpointStore(root, runId).load()?.done.size).toBe(0)
    } finally {
      reply.release()
      await paused
    }
    const [{ id: runId }] = owner.listRuns()
    beforeReply = () => undefined
    progress = () => undefined
    const completed = await competing.resume(runId)
    expect(completed).toMatchObject({ runId, stats: { notes: 2, calls: 2 } })
    expect(requests.map(({ chunks }) => chunks)).toEqual([[1], [3]])
    expect(owner.listRuns()).toMatchObject([{ id: runId, unfinished: false }])
  })

  it('closes the active owner with a pending response and lets a new owner resume', async () => {
    const owner = open()
    const { id } = await owner.pickVault()
    const { preparedId } = await owner.estimate(id)
    const arrived = latch()
    const reply = latch()
    let inFlightSignal: AbortSignal | undefined
    beforeReply = (signal) => {
      inFlightSignal = signal
      beforeReply = () => undefined
      arrived.release()
      return reply.reached
    }
    const initial = owner.run(id, { preparedId, readingMode: 'sample' })
    const aborted = expect(initial).rejects.toThrow(/abort|cancel/i)
    let runId: string
    try {
      await Promise.race([arrived.reached, initial])
      runId = owner.activeRunId!
      expect(inFlightSignal?.aborted).toBe(false)
      const closing = owner.close()
      expect(inFlightSignal?.aborted).toBe(true)
      reply.release()
      await closing
      expect(owner.activeRunId).toBeUndefined()
    } finally {
      reply.release()
      await aborted
    }

    expect(requests.map(({ chunks }) => chunks)).toEqual([[1]])
    expect(checkpointStore(root, runId).load()?.done.size).toBe(0)
    expect(readRunNotes(root, runId)).toEqual([])
    await expect(owner.run(id, { preparedId, readingMode: 'sample' })).rejects.toThrow(/vault closed/i)

    const reopened = open()
    expect(reopened.listRuns()).toMatchObject([{ id: runId, unfinished: true }])
    await expect(reopened.resume(runId)).resolves.toMatchObject({ runId, stats: { notes: 2, calls: 2 } })
    expect(requests.map(({ chunks }) => chunks)).toEqual([[1], [1], [3]])
    expect(reopened.listRuns()).toMatchObject([{ id: runId, unfinished: false }])
  })

  it('rejects a vault swap during a pending response before checkpointing or sending more passages', async () => {
    const service = open()
    const { id } = await service.pickVault()
    const { preparedId } = await service.estimate(id)
    const arrived = latch()
    const reply = latch()
    beforeReply = () => {
      beforeReply = () => undefined
      arrived.release()
      return reply.reached
    }
    const initial = service.run(id, { preparedId, readingMode: 'sample' })
    const rejected = expect(initial).rejects.toThrow(/vault.*changed/i)
    const original = `${root}-original`
    let renamed = false
    try {
      await Promise.race([arrived.reached, initial])
      const runId = service.activeRunId!
      expect(runId).toBeTruthy()
      await rename(root, original)
      renamed = true
      // Give the replacement a valid-looking, unfinished copy so a guard
      // checking only the existence of the run directory cannot pass.
      await cp(original, root, { recursive: true })
      const replacement = runDir(root, runId)
      const names = (await readdir(replacement, { recursive: true })).sort()
      const filesBefore = await Promise.all(names.map((name) => readFile(join(replacement, name))))
      expect(checkpointStore(root, runId).load()?.done.size).toBe(0)

      reply.release()
      await rejected
      expect(requests.map(({ chunks }) => chunks)).toEqual([[1]])
      expect((await readdir(replacement, { recursive: true })).sort()).toEqual(names)
      expect(await Promise.all(names.map((name) => readFile(join(replacement, name))))).toEqual(filesBefore)
      expect(readRunNotes(root, runId)).toEqual([])
      await expect(service.resume(runId)).rejects.toThrow(/vault.*changed/i)
      expect(makeChat).toHaveBeenCalledTimes(1)
    } finally {
      reply.release()
      await initial.catch(() => undefined)
      if (renamed) {
        await rm(root, { recursive: true, force: true })
        await rename(original, root)
      }
    }
  })
})
