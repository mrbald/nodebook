import { randomUUID } from 'crypto'
import { statSync } from 'fs'
import { basename } from 'path'
import type { ModelStage } from '../../shared/bookExchange'
import { encodingSample } from '../../shared/encodingSample'
import { IMPORT_TEXT_ENCODINGS, importTextEncodingLabel } from '../../shared/textEncodings'
import type { DistillDocument, DistillEstimate, DistillProgress, DistillReadingMode, DistillRunInfo, DistillRunResult } from '../../shared/types'
import type { NoteAlias } from '../../shared/markdown/resolveTarget'
import type { GraphRows } from '../graph'
import { DEFAULT_INPUT_BUDGET, type ChatModel, type ProviderConfig } from '../rag/provider'
import { scanVault } from '../vaultListing'
import {
  archivedFigureRunIds, archivedVaultRunIds, beginRun, checkpointStore, contentHash, isUnfinishedRun,
  listRuns, migrateDistillRuns, previousVaultOutputs, readingOutcome, readMergeManifest, readRunJson,
  readRunMeta, readRunSource, RESERVED_RUN_IDS, runDir, sourceNoteName, stagedNotePath,
  type CheckpointStore, type RunSource, type writeRunArtifact
} from './artifact'
import { readBookExchange } from './bookTransfer'
import { convertDocumentWithCoverage, supportsImportTextEncoding } from './convert'
import { normalizeFocus } from './extract'
import { localDirectory } from './figureFiles'
import { stageRecorder } from './provenance'
import {
  approveDistillReading, checkDistillReading, distill, figureOnlyResult, previewDistillReading, probeChat,
  type DistillEmbedder, type DistillResult, type SavedReadingPlan
} from './run'
import { distillRunId, uniqueRunId } from './runId'
import { bindPickedSource, prepareSource, publishSource, type PickedSourceFile, type PreparedSource } from './sources'
import {
  captureVaultNotes, checkVaultRoot, VAULT_SNAPSHOT_FILE, vaultProviderDestination, vaultProviderKey, type VaultReadingInput
} from './vaultSnapshot'

interface DistillBudget {
  inputBudget: number
  windowSize: number
  maxCalls: number
}

interface DistillSelection {
  focus?: string
  encoding?: string
}

export interface DistillEstimateOptions extends DistillSelection {
  fromPreparedId?: string
  sampleCalls?: number
}

export interface DistillRunOptions extends DistillSelection {
  preparedId?: string
  readingMode?: DistillReadingMode
}

export interface DistillCommandDependencies {
  chatConfig(): ProviderConfig | null
  budget(): DistillBudget
  embedModel(): string
  version: string
  makeChat(config: ProviderConfig): ChatModel
  makeEmbedder(model: string, onRuntime: (info: { model?: string; engineVersion?: string }) => void): DistillEmbedder
  onProgress?(runId: string, progress: DistillProgress): void
  vaultTriples(): GraphRows['triples']
  vaultAliases(): NoteAlias[]
  /** An indexed host may also build its derived cache when publishing. */
  publishRun: (...args: Parameters<typeof writeRunArtifact>) => { dir: string }
}

// Keep the selected path and preview text private until the run is approved.
interface PickedDocument {
  path: string
  file: PickedSourceFile | null
  vault?: { text: string; reading: VaultReadingInput; rootIdentity: string }
  estimateRequest?: AbortController
  estimated?: {
    id: string
    focus: string
    choice?: string
    source?: PreparedSource
    providerKey?: string
    reading: ReturnType<typeof previewDistillReading>
    budget: DistillBudget
  }
}
const distillEncodingOptions = IMPORT_TEXT_ENCODINGS.map(({ id, label }) => ({ name: id, label }))

interface ActiveRun {
  id: string
  controller: AbortController
  done: Promise<DistillRunResult>
}

// Aliases of the same vault share one run slot within the process.
const activeByVault = new Map<string, ActiveRun>()

function directoryIdentity(root: string): string | undefined {
  try {
    const stat = statSync(root, { bigint: true })
    if (stat.isDirectory()) return `${stat.dev}:${stat.ino}`
  } catch {
    // The folder was removed or is no longer readable.
  }
  return undefined
}

/** Prepare a picked document in memory until the reader confirms the import. */
async function preparePicked(root: string, picked: PickedDocument, encoding?: string, signal?: AbortSignal): Promise<PreparedSource> {
  const file = picked.file
  if (!file) throw new Error('The picked document is unavailable. Pick it again.')
  return prepareSource(root, file.path, convertDocumentWithCoverage, { picked: file, encoding, signal })
}

function validateEncodingChoice(picked: PickedDocument, encoding: unknown): void {
  if (encoding === undefined) return
  if (picked.vault || !supportsImportTextEncoding(picked.path) || !distillEncodingOptions.some((item) => item.name === encoding)) {
    throw new Error('Pick a supported text encoding for this document.')
  }
}

/**
 * One open vault's Distill workflow. Hosts own user interaction and model
 * adapters. A second host may use the same durable artifacts without a
 * canonical vault index or an Electron process.
 */
export class DistillCommands {
  private readonly pickedDocs = new Map<string, PickedDocument>()
  private capturingVault?: AbortController
  private activeDistill?: ActiveRun
  private readonly rootIdentity: string
  private closed = false

  constructor(private readonly root: string, private readonly deps: DistillCommandDependencies) {
    const identity = directoryIdentity(root)
    if (!identity) throw new Error('The vault folder changed. Open it again.')
    this.rootIdentity = identity
    // Old runs lived in the rebuildable index directory. Move them before
    // listing or resuming so their existing merge manifests remain usable.
    migrateDistillRuns(root)
  }

  get activeRunId(): string | undefined {
    return activeByVault.get(this.rootIdentity)?.id
  }

  private checkOpen(): void {
    if (this.closed) throw new Error('The vault closed. Open it again.')
    if (directoryIdentity(this.root) !== this.rootIdentity) throw new Error('The vault folder changed. Open it again.')
  }

  private withDistillRun(id: string, work: (signal: AbortSignal) => Promise<DistillRunResult>): Promise<DistillRunResult> {
    if (this.activeRunId) throw new Error('Distillation is already in progress. Wait for it to finish or pause it.')
    const controller = new AbortController()
    const done = Promise.resolve().then(() => {
      controller.signal.throwIfAborted()
      this.checkOpen()
      return work(controller.signal)
    }).finally(() => {
      activeByVault.delete(this.rootIdentity)
      this.activeDistill = undefined
    })
    const active = { id, controller, done }
    activeByVault.set(this.rootIdentity, active)
    this.activeDistill = active
    return done
  }

  cancel(runId: string): void {
    if (this.activeDistill?.id === runId) this.activeDistill.controller.abort()
  }

  async close(): Promise<void> {
    this.closed = true
    const stopping = this.activeDistill
    stopping?.controller.abort()
    this.capturingVault?.abort()
    for (const picked of this.pickedDocs.values()) picked.estimateRequest?.abort()
    this.pickedDocs.clear()
    await stopping?.done.catch(() => {})
  }

  pickDocument(path: string): DistillDocument {
    this.checkOpen()
    const id = randomUUID()
    this.pickedDocs.set(id, { path, file: bindPickedSource(path) })
    return {
      id,
      name: basename(path),
      encodingOptions: supportsImportTextEncoding(path) ? structuredClone(distillEncodingOptions) : undefined
    }
  }

  discardPick(docId: string): void {
    this.pickedDocs.get(docId)?.estimateRequest?.abort()
    this.pickedDocs.delete(docId)
  }

  async pickVault(): Promise<DistillDocument> {
    this.checkOpen()
    const root = this.root
    if (this.activeRunId) throw new Error('Pause the active distill run before preparing another.')
    const rootIdentity = checkVaultRoot(root)
    this.capturingVault?.abort()
    const controller = new AbortController()
    this.capturingVault = controller
    try {
      const listing = await scanVault(root, controller.signal)
      if (this.closed) throw new Error('The vault changed. Open the vault snapshot again.')
      controller.signal.throwIfAborted()
      checkVaultRoot(root, rootIdentity)
      const snapshot = await captureVaultNotes(root, listing.files, controller.signal,
        previousVaultOutputs(root), this.deps.vaultTriples(), this.deps.vaultAliases())
      controller.signal.throwIfAborted()
      checkVaultRoot(root, rootIdentity)
      if (this.closed) throw new Error('The vault changed. Open the vault snapshot again.')
      for (const [id, picked] of this.pickedDocs) {
        if (!picked.vault) continue
        picked.estimateRequest?.abort()
        this.pickedDocs.delete(id)
      }
      const id = randomUUID()
      this.pickedDocs.set(id, { path: VAULT_SNAPSHOT_FILE, file: null, vault: { ...snapshot, rootIdentity } })
      return { id, name: sourceNoteName(VAULT_SNAPSHOT_FILE), vaultNotes: snapshot.reading.notes.length }
    } finally {
      if (this.capturingVault === controller) this.capturingVault = undefined
    }
  }

  async estimate(docId: string, { focus, encoding, fromPreparedId, sampleCalls }: DistillEstimateOptions = {}): Promise<DistillEstimate> {
    this.checkOpen()
    const picked = this.pickedDocs.get(docId)
    if (!picked) throw new Error('Unknown document — pick it again.')
    validateEncodingChoice(picked, encoding)
    const asked = normalizeFocus(focus)
    const previous = picked.estimated
    if (fromPreparedId !== undefined && (previous?.id !== fromPreparedId || previous.choice !== encoding)) {
      throw new Error('The preview changed. Review the document again before distilling.')
    }
    const request = randomUUID()
    picked.estimateRequest?.abort()
    const controller = new AbortController()
    picked.estimateRequest = controller
    // The focus rides in every prompt, so it costs window room — the estimate
    // has to be made against the same budget the run will have.
    let source: PreparedSource | undefined
    const snapshot = picked.vault
    const cfg = snapshot ? this.deps.chatConfig() : null
    const providerKey = snapshot ? vaultProviderKey(cfg) : undefined
    try {
      if (snapshot && fromPreparedId !== undefined && previous?.providerKey !== providerKey)
        throw new Error('The chat destination or model changed. Review the vault again.')
      if (!snapshot) source = fromPreparedId !== undefined && previous ? previous.source :
        await preparePicked(this.root, picked, encoding, controller.signal)
      controller.signal.throwIfAborted()
    } finally {
      if (picked.estimateRequest === controller) picked.estimateRequest = undefined
    }
    if (this.pickedDocs.get(docId) !== picked) throw new Error('The import is no longer available. Pick the document again.')
    this.checkOpen()
    const text = snapshot?.text ?? source!.text
    const record = source?.record
    const budget = fromPreparedId !== undefined && previous ? previous.budget : { ...this.deps.budget() }
    const reading = previewDistillReading(text, { ...budget, focus: asked }, record?.figures, sampleCalls, snapshot?.reading)
    const full = { calls: reading.full.windows.length, coverage: reading.full.coverage }
    const sample = { calls: reading.sample.windows.length, coverage: reading.sample.coverage }
    const decoded = record?.encoding
    this.checkOpen()
    picked.estimated = { id: request, focus: asked, choice: encoding, source, providerKey, reading, budget }
    return structuredClone({
      ...(reading.requiresChoice ? sample : full),
      chunks: reading.chunks,
      totalWindows: full.calls,
      maxCalls: reading.maxCalls,
      requiresChoice: reading.requiresChoice,
      full,
      sample,
      pdf: record?.pdf,
      figures: record?.figures,
      figureCoverage: record?.figureCoverage,
      ...(snapshot && reading.vaultCounts ? {
        vault: { notes: snapshot.reading.notes.length, destination: vaultProviderDestination(cfg), ...reading.vaultCounts }
      } : {}),
      preparedId: request,
      encoding: decoded && {
        ...decoded,
        label: importTextEncodingLabel(decoded.name),
        preview: encodingSample(text),
        options: distillEncodingOptions
      }
    })
  }

  async run(docId: string, { focus, encoding, preparedId, readingMode }: DistillRunOptions = {}): Promise<DistillRunResult> {
    this.checkOpen()
    const root = this.root
    const picked = this.pickedDocs.get(docId)
    if (!picked) throw new Error('Unknown document — pick it again.')
    validateEncodingChoice(picked, encoding)
    const filePath = picked.path
    // Normalised (and capped) here, before the id is spent: an over-long
    // focus must cost the user nothing but the message that says so.
    const asked = normalizeFocus(focus)
    const previous = picked.estimated
    const estimated = previous && previous.choice === encoding && previous.focus === asked
      ? previous : undefined
    if ((preparedId !== undefined && estimated?.id !== preparedId) || (picked.vault && !preparedId)) {
      throw new Error('The preview changed. Review the document again before distilling.')
    }
    // Claim the slot before any await so two clicks cannot start a run.
    const runId = uniqueRunId(distillRunId(filePath), [
      ...listRuns(root),
      ...archivedFigureRunIds(root),
      ...archivedVaultRunIds(root),
      ...RESERVED_RUN_IDS
    ])
    return this.withDistillRun(runId, async (signal) => {
      picked.estimateRequest?.abort()
      if (picked.vault) {
        const providerKey = estimated?.providerKey
        if (!estimated || !providerKey || providerKey !== vaultProviderKey(this.deps.chatConfig()))
          throw new Error('Review the vault with the current chat settings before distilling.')
        if (this.closed || this.pickedDocs.get(docId) !== picked)
          throw new Error('The vault preview changed. Review the vault again.')
        checkVaultRoot(root, picked.vault.rootIdentity)
        const readingPlan = approveDistillReading(estimated.reading, readingMode, true)
        const { text, reading: { notes } } = picked.vault
        const args = {
          file: VAULT_SNAPSHOT_FILE,
          sourceKind: 'vault' as const,
          text,
          hash: contentHash(text),
          vaultSnapshot: { id: runId, providerKey, notes }
        }
        this.pickedDocs.delete(docId)
        return this.runDistillPipeline(runId, args, { resume: false, signal, focus: asked || undefined, readingPlan })
      }
      const source = estimated?.source ?? await preparePicked(root, picked, encoding, signal)
      if (source.record.encoding?.uncertain && preparedId === undefined) {
        throw new Error('Review and confirm the text encoding before distilling.')
      }
      signal.throwIfAborted()
      if (this.closed) throw new Error('The vault changed. Pick the document again.')
      if (this.pickedDocs.get(docId) !== picked) throw new Error('The import was discarded. Pick it again.')
      const preview = estimated?.reading ??
        previewDistillReading(source.text, { ...this.deps.budget(), focus: asked }, source.record.figures)
      const readingPlan = approveDistillReading(preview, readingMode, preparedId !== undefined)
      signal.throwIfAborted()
      this.checkOpen()
      publishSource(root, source)
      this.pickedDocs.delete(docId)
      return this.runDistillPipeline(runId, {
        file: basename(filePath),
        text: source.text,
        pdf: source.record.pdf,
        figures: source.record.figures,
        figureCoverage: source.record.figureCoverage,
        hash: source.hash,
        originalPath: source.record.originalPath
      }, {
        resume: false,
        signal,
        focus: asked || undefined,
        readingPlan
      })
    })
  }

  // Continue a run that was cancelled or interrupted. Everything it needs is in
  // its own folder — the converted text and the windows already extracted — so
  // the original document does not have to be anywhere near.
  async resume(runId: string): Promise<DistillRunResult> {
    this.checkOpen()
    const root = this.root
    checkVaultRoot(root)
    if (!isUnfinishedRun(root, runId)) throw new Error('That run has already finished.')
    return this.withDistillRun(runId, async (signal) => {
      const source = readRunSource(root, runId)
      if (!source) throw new Error("That run can't be resumed — its saved text is missing.")
      const run = readRunJson(root, runId)
      return this.runDistillPipeline(runId, source, { resume: true, focus: run?.focus, readingPlan: run?.readingPlan, signal })
    })
  }

  // Staged runs with enough context to render a list: note count and theme
  // names (from the run's meta.json), and whether the run is already merged.
  listRuns(): DistillRunInfo[] {
    this.checkOpen()
    const root = this.root
    const out: DistillRunInfo[] = []
    for (const id of listRuns(root)) {
      // Per entry, not per list: `.distill/` is a real directory a user can put
      // things in, and one unreadable run must not take the whole sidebar down.
      try {
        const meta = readRunMeta(root, id)
        // `meta.json` only exists once a run has FINISHED, so a paused run's
        // focus comes from the start marker instead — which is exactly the
        // moment the user needs to know which reading they would resume.
        const run = readRunJson(root, id)
        const focus = meta?.focus ?? run?.focus
        const imported = meta ? readBookExchange(root, id) : null
        // The artifact total can include generated theme notes. Show the same
        // content-note count as the completion notice when the run recorded it.
        const contentNotes = meta?.stats?.notes
        out.push({
          id,
          ...(run?.sourceKind === 'vault' ? { sourceKind: 'vault' as const } : {}),
          ...(imported ? { title: imported.title, gallery: imported.gallery ? stagedNotePath(root, id, imported.gallery) ?? undefined : undefined } : {}),
          notes: typeof contentNotes === 'number' && Number.isSafeInteger(contentNotes) && contentNotes >= 0
            ? contentNotes : meta?.notes ?? 0,
          themes: meta?.themes ?? [],
          ...(focus ? { focus } : {}),
          ...(meta ? { reading: imported?.provenance.reading ?? readingOutcome(run, meta.stats) } : {}),
          merged: readMergeManifest(root, id)?.complete === true,
          unfinished: isUnfinishedRun(root, id)
        })
      } catch {
        /* not a run we can describe — leave it out of the list */
      }
    }
    return out
  }

  /**
   * Drive one distill run — fresh or resumed — from converted text to a staged
   * artifact. Both entry points share this so a resume behaves exactly like a
   * run: same single-run slot, same pre-flight, same progress, same checkpoint.
   *
   * The run dir is created (`beginRun`) before extraction: that record
   * plus the checkpoint is what makes a cancelled or crashed run resumable, and
   * `meta.json` — written only on success — is what marks it finished.
   */
  private async runDistillPipeline(
    runId: string,
    source: RunSource,
    opts: { resume: boolean; focus?: string; signal: AbortSignal; readingPlan?: SavedReadingPlan }
  ): Promise<DistillRunResult> {
    const root = this.root
    const dir = runDir(root, runId)
    const checkRun = (): void => {
      this.checkOpen()
      if (source.vaultSnapshot) checkVaultRoot(root, this.rootIdentity)
      if (!localDirectory(root, dir)) throw new Error('Staged run is unavailable.')
    }
    if (source.vaultSnapshot) checkVaultRoot(root, this.rootIdentity)
    const saved = checkpointStore(root, runId)
    const checkpoint: CheckpointStore = {
      load: () => {
        this.checkOpen()
        return saved.load()
      },
      save: (record) => {
        checkRun()
        saved.save(record)
      }
    }
    const hasText = checkDistillReading(source, opts.readingPlan, checkpoint)
    const onlyFigures = !!source.figures?.length && !hasText
    const config = onlyFigures ? null : this.deps.chatConfig()
    const cfg = config ? { ...config, args: config.args?.slice() } : null
    if (source.vaultSnapshot && source.vaultSnapshot.providerKey !== vaultProviderKey(cfg))
      throw new Error('The chat destination or model changed. Restore the settings approved for this vault reading.')
    if (!onlyFigures && !cfg) throw new Error('Distill needs a chat provider — set [talk.chat] in Settings.')
    opts.signal.throwIfAborted()
    this.checkOpen()
    if (!opts.resume)
      beginRun(root, runId, source, { provider: cfg?.kind ?? 'none', model: cfg?.model ?? '' }, opts.focus, opts.readingPlan)
    this.deps.onProgress?.(runId, { phase: 'starting', done: 0, total: 0 })
    opts.signal.throwIfAborted()
    checkRun()
    let result: DistillResult
    if (cfg) {
      const embedModel = this.deps.embedModel()
      checkRun()
      const writeStage = stageRecorder(root, runId, cfg, embedModel, this.deps.version, !!source.vaultSnapshot)
      const recordStage: typeof writeStage = (stage, observed) => {
        checkRun()
        writeStage(stage, observed)
      }
      let activeStage: ModelStage | undefined
      const model = this.deps.makeChat({ ...cfg, vaultInput: !!source.vaultSnapshot, onModel: model => {
        if (activeStage) recordStage(activeStage, { model })
      } })
      const chat: ChatModel = {
        id: model.id,
        inputBudget: model.inputBudget,
        chat(request) {
          checkRun()
          return model.chat(request)
        },
        probe: model.probe && ((signal) => {
          checkRun()
          return model.probe!(signal)
        })
      }
      // Fail fast: confirm the model actually responds (key valid, local server up)
      // BEFORE the expensive embedding, not half-way through the run. CLI backends
      // have multi-second cold starts (measured ~6.5s for a trivial codex round-trip).
      try {
        await probeChat(chat, AbortSignal.any([opts.signal, AbortSignal.timeout(30_000)]))
      } catch (err) {
        opts.signal.throwIfAborted()
        checkRun()
        throw new Error(
          `Can't start distilling — the chat model didn't respond. Check [talk.chat]: the provider, an API key (Anthropic/OpenAI), that your local server (LM Studio/Ollama) is running at the right baseUrl, or that your CLI is installed and signed in (codex login, claude auth login). ${err instanceof Error ? err.message : ''}`.trim(),
          { cause: err }
        )
      }
      opts.signal.throwIfAborted()
      checkRun()
      const embedder = this.deps.makeEmbedder(embedModel, info => recordStage('grouping', info))
      result = await distill(
        source,
        {
          chat,
          embedder: {
            embed(texts, signal) {
              checkRun()
              return embedder.embed(texts, signal)
            }
          }
        },
        {
          // Runs without an approved snapshot predate the choice. Old
          // checkpoint windows win; a marker-only run uses historical defaults.
          inputBudget: DEFAULT_INPUT_BUDGET,
          readingPlan: opts.readingPlan,
          focus: opts.focus,
          signal: opts.signal,
          onModelStage: stage => { activeStage = stage; recordStage(stage) },
          onProgress: (p) => this.deps.onProgress?.(runId, p),
          checkpoint
        }
      )
    } else {
      result = figureOnlyResult()
    }
    // meta.json stores a flat map of numbers, so the drop reasons are
    // spread out of their nested shape here.
    opts.signal.throwIfAborted()
    const { droppedByReason: why, ...flatStats } = result.stats
    const stats = {
      ...flatStats,
      failedReadingSteps: result.failedReadingSteps,
      droppedNoEvidence: why.noEvidence,
      droppedNotFound: why.notFound,
      droppedAmbiguous: why.ambiguous
    }
    checkRun()
    this.deps.publishRun(
      root,
      runId,
      source,
      result.notes,
      stats,
      result.themes,
      opts.focus
    )
    return {
      runId,
      sourceName: source.sourceKind === 'vault' ? sourceNoteName(source.file) : basename(source.file),
      stats: result.stats,
      reading: readingOutcome({ readingPlan: opts.readingPlan, pdf: source.pdf }, stats),
      pdf: source.pdf,
      figures: source.figures,
      figureCoverage: source.figureCoverage
    }
  }
}
