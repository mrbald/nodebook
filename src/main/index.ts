import { ResearchCommands } from './research/commands'
import { codexResearchDependencies } from './research/codex'
import type { ResearchRequest } from '../shared/research'
import { isFieldName, type NoteQuery } from '../shared/properties'
import { handleFigureRequest, searchFigureSources } from './figureProtocol'
import { registerBookIpc } from './distill/bookIpc'
import { registerPictureIpc } from './pictureIpc'
import { atomicWrite, writeNew } from './diskWrite'
import { FigureAnalyses } from './distill/figureAnalysis'
import { resolveNoteFigureBytes, resolveNoteFigures } from './distill/noteFigures'
import type { FigureAnalysis, FigureAnalysisStatus, FigureContext } from '../shared/figures'
import { app, shell, BrowserWindow, ipcMain, dialog, crashReporter, protocol } from 'electron'
import { join, dirname, resolve, basename, relative } from 'path'
import {
  promises as fs,
  existsSync,
  realpathSync,
  statSync,
  writeFileSync,
  readFileSync
} from 'fs'
import { randomUUID } from 'crypto'
import { setImmediate as yieldToLoop } from 'timers/promises'
import { fileNamed, withinRoot, reallyWithinRoot, ignoredInVault, validName } from './paths'
import chokidar, { type FSWatcher } from 'chokidar'
import type {
  GraphOptions,
  HeadingRenamePlan,
  HeadingRenameResult,
  MenuState,
  OutlinePreview,
  OutlineRequest,
  RenamePlan,
  RenameResult,
  SaveFileResult,
  SaveOutlineRequest,
  SaveOutlineResult,
  VaultListing
} from '../shared/types'
import { suggestFromRows, textStamp, VaultIndex } from './indexer'
import { overlayGraph, noteName } from './graph'
import { noteGist } from '../shared/markdown/noteGist'
import { MD_EXT, scanVault } from './vaultListing'
import type { LinkEdit } from './renameLinks'
import { linkText } from '../shared/markdown/linkText'
import { renameHeading } from './renameHeading'
import type { HeadingRef } from '../shared/markdown/headings'
import { NOT_MERGED, readOutlineFile, saveOutline } from './outlineFile'
import { nextAnswer, readAnswer, writeAnswer } from '../shared/revisit'
import { isResearchPage } from './research/publish'
import {
  createFolder, createNote, markdownUnder, moveUnlessTaken, notesAt, planHeading, planLinks, readVault, taken,
  type LinkPlan
} from './vaultFiles'
import { noteVector, sameAsCandidatesYielding, type NoteVec } from './distill/sameAs'
import { chunkMarkdown, embedText } from './rag/chunk'
import { DistillCommands } from './distill/commands'
import type { DistillEmbedder } from './distill/run'
import { StagedRunStore } from './distill/staged'
import { ReadingCopies, READING_COPY_EXTENSIONS } from './distill/readingCopy'
import { originalPathOf } from './distill/sources'
import {
  mergeRun,
  unmergeRun,
  readMergeManifest,
  readRunMeta,
  readRunJson,
  readRunNotes,
  runDir,
  sourceNoteName,
  contentHash,
  readVaultCitation,
  SOURCES_FOLDER
} from './distill/artifact'
import { mergePlan, twinOf } from './distill/mergePlan'
import { Telemetry } from './telemetry'
import {
  ensureSettingsFile,
  readSettings,
  setThemeMode,
  setTalkEnabled,
  settingsPath as settingsFilePath,
  settingsSyntaxError,
  chatProviderConfig,
  migrateEmbedModel,
  DEFAULT_TOML,
  type ThemeMode
} from './settings'
import { makeChatModel } from './rag/chat'
import { ASK_SYSTEM, NO_ASK_EVIDENCE, authoredAskPassages, packAskContext } from './rag/ask'
import { DEFAULT_INPUT_BUDGET, inputBudgetFor } from './rag/provider'
import { buildAppMenu } from './menu'
import { addRecent } from './recents'
import type {
  AskRequest,
  AskResult,
  TalkStatus,
  DistillReadingMode,
  DistillDocument,
  DistillMergePlan,
  DistillMergeResult,
  DistillMergeStatus,
  DistillUnmergeResult,
  DistillVaultEvidence
} from '../shared/types'

// Expose SharedArrayBuffer to the renderer so onnxruntime-web can run its WASM
// threaded (embedding otherwise pins a single core). The renderer is never
// crossOriginIsolated (prod loads file://, which can't carry COOP/COEP
// headers), so this Chromium feature flag is the only route to SAB — verified:
// it works from here but NOT as a CLI switch. ort still needs an explicit
// numThreads because its auto path is gated on crossOriginIsolated (see
// embed.worker.ts). Must run before app is ready.
app.commandLine.appendSwitch('enable-features', 'SharedArrayBuffer')

// Name the app so the macOS menu bar / dialogs say "Nodebook", not "Electron".
// (In `npm run dev` the bold app-menu title is still read from the Electron.app
// bundle and shows "Electron"; the packaged build uses productName "Nodebook"
// everywhere. setName fixes the submenu items + dialogs in both.)
app.setName('Nodebook')
app.setAboutPanelOptions({ applicationName: 'Nodebook' })

// Allow relocating the config/userData dir (used by tests for isolation, and
// useful for a portable install). Must run before app is ready.
if (process.env['NODEBOOK_USER_DATA']) {
  app.setPath('userData', process.env['NODEBOOK_USER_DATA'])
}

// Keep post-start macOS test main-process crash dumps in Playwright's output.
const e2eCrashDumps = process.env['NODEBOOK_E2E_CRASH_DUMPS']
if (process.platform === 'darwin' && process.env['NODEBOOK_E2E'] === '1' && e2eCrashDumps) {
  app.setPath('crashDumps', e2eCrashDumps)
  crashReporter.start({ uploadToServer: false, ignoreSystemCrashHandler: true })
}

let mainWindow: BrowserWindow | null = null
let closeReady = false
let pendingClose: { window: BrowserWindow; quit: boolean } | null = null
let closeApproved: BrowserWindow | null = null

function deferClose(window: BrowserWindow, quit: boolean): boolean {
  if (!closeReady || closeApproved === window || window.webContents.isCrashed()) return false
  if (pendingClose) {
    pendingClose.quit ||= quit
  } else {
    pendingClose = { window, quit }
    window.webContents.send('window:close-request')
  }
  return true
}

function createWindow(): void {
  const window = new BrowserWindow({
    width: 1100,
    height: 760,
    show: false,
    title: 'Nodebook',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      // The preload uses only contextBridge + ipcRenderer, so the renderer can
      // run fully sandboxed — a compromised page gets no Node capabilities.
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  mainWindow = window

  window.on('close', (event) => {
    if (deferClose(window, false)) event.preventDefault()
  })
  window.on('closed', () => {
    closeResearch()
    mainWindow = null
    pendingClose = null
    closeApproved = null
    closeReady = false
  })
  window.webContents.on('did-navigate', closeResearch)
  window.webContents.on('render-process-gone', closeResearch)
  window.webContents.on('did-start-loading', () => {
    closeReady = false
    pendingClose = null
  })

  // In e2e the window is driven over CDP and never needs OS focus, so show it
  // inactive — otherwise each test run pops a window that steals the keyboard
  // from whatever the developer is typing into.
  mainWindow.on('ready-to-show', () =>
    process.env['NODEBOOK_E2E'] ? mainWindow?.showInactive() : mainWindow?.show()
  )

  // Book and vault Markdown are documents. Only Nodebook loads the app window.
  mainWindow.webContents.on('will-navigate', event => event.preventDefault())
  mainWindow.webContents.setWindowOpenHandler((details) => {
    if (/^https?:\/\//i.test(details.url)) void shell.openExternal(details.url)
    return { action: 'deny' }
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

// ---------------------------------------------------------------------------
// Vault file discovery
// ---------------------------------------------------------------------------

/** True only if p is the vault root or strictly inside it. Resolves `..`/`.`
 *  segments first — a raw prefix check passes `/vault/../../etc/passwd`. */
function withinVault(p: string): boolean {
  return !!vaultRoot && withinRoot(vaultRoot, p)
}

// file:read / file:save serve note files (inside the vault) AND the settings
// file (in userData). Anything else is rejected, so a crafted path from the
// renderer can't read/overwrite arbitrary files.
function isAccessibleFile(p: string): boolean {
  return withinVault(p) || resolve(p) === settingsFilePath()
}

/** The text of a file that Nodebook is about to change. Throws for bytes that are
 *  not UTF-8 text: they would come back as `\uFFFD`, and a save would keep that. */
function readText(path: string): string {
  const bytes = readFileSync(path)
  const text = bytes.toString('utf8')
  if (!Buffer.from(text).equals(bytes)) {
    throw new Error('This file is not saved as UTF-8 text, and saving it here would damage it. Convert it to UTF-8 first.')
  }
  return text
}

/** The same, or null when there is no such file. */
function readDiskVersion(path: string): string | null {
  try {
    return readText(path)
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
}

// ---------------------------------------------------------------------------
// Index lifecycle — one VaultIndex + one chokidar watcher per open vault. The
// DB lives in <vault>/.nodebook/ (gitignored, rebuildable). Re-indexing is
// idempotent (delete-then-insert), so a save firing both our own re-index and
// the watcher's change event is harmless.
// ---------------------------------------------------------------------------

let index: VaultIndex | null = null
let watcher: FSWatcher | null = null
let vaultRoot: string | null = null
let distillRuns: StagedRunStore | null = null
let clearBookPreview: (() => void) | undefined
const askAbort = new Map<string, AbortController>()
const vaultThemesAbort = new Map<string, AbortController>()
let distillCommands: DistillCommands | null = null
let researchCommands: ResearchCommands | null = null
const telemetry = new Telemetry()
const readingCopies = new ReadingCopies(app.getPath('userData'))
const figureAnalyses = new FigureAnalyses(app.getPath('userData'))

// Pending distill embed round-trips (the renderer WASM embedder answers main's
// requests over IPC), keyed by their reply channel. Tracked globally so a
// vault close can fail them fast instead of leaving `ipcMain.once` listeners —
// and the run awaiting them — hanging forever.
const pendingEmbeds = new Map<string, (err: Error) => void>()

// What the merge dialog last showed for a run, kept until Merge or vault close:
// the twins proposed by meaning (staged name → vault note), so Merge does not
// embed twice; and the twin beside every tick-box (a clash's namesake or the
// proposal), so a tick can be checked against the plan recomputed at merge
// time — a tick means "same as the twin I was shown", nothing else.
const shownCandidates = new Map<string, Map<string, string>>()
const shownTwins = new Map<string, Map<string, string>>()
const distillWrites = new Map<string, Promise<void>>()

/** Merge, undo and discard share figure ownership. An undo can yield while
 *  moving edited files to the Trash, so order those writes within each vault. */
function queueDistillWrite<T>(root: string, write: () => T | Promise<T>): Promise<T> {
  const result = (distillWrites.get(root) ?? Promise.resolve()).then(write)
  const done = result.then(() => {}, () => {})
  distillWrites.set(root, done)
  void done.then(() => {
    if (distillWrites.get(root) === done) distillWrites.delete(root)
  })
  return result
}

// ---------------------------------------------------------------------------
// Renaming — `renameLinks.ts` decides what each link becomes, `vaultFiles.ts`
// reads the notes. This side writes only over the exact bytes the plan was made
// from. Nothing is kept between the question and the answer: the rename plans
// again, so it also covers notes that changed meanwhile.
// ---------------------------------------------------------------------------

/** Where a rename would land, or null for a bad name or one already taken. */
async function renameDestination(oldPath: string, newName: string): Promise<string | null> {
  const name = validName(newName)
  if (!name || !vaultRoot || !reallyWithinRoot(vaultRoot, oldPath) || oldPath === vaultRoot) return null
  const stat = await fs.stat(oldPath).catch(() => null)
  if (!stat) return null
  const newPath = join(dirname(oldPath), stat.isDirectory() || MD_EXT.test(name) ? name : `${name}.md`)
  return taken(oldPath, newPath) ? null : newPath
}

/** Change a note the editor is not writing, unless it changes on disk meanwhile. */
function editNote(path: string, edit: (current: string, root: string, owner: VaultIndex) => string): void {
  const refused = 'Only a note in the open vault can be edited here.'
  if (!vaultRoot || !index || !withinVault(path)) throw new Error(refused)
  const file = realpathSync(path)
  if (!withinRoot(vaultRoot, file) || !MD_EXT.test(file) || ignoredInVault(vaultRoot)(file)) throw new Error(refused)
  const before = readFileSync(file)
  const current = before.toString('utf8')
  const unchanged = (): boolean => readFileSync(file).equals(before)
  if (!Buffer.from(current).equals(before)) throw new Error('This note is not saved as UTF-8 text.')
  const content = edit(current, vaultRoot, index)
  if (!atomicWrite(file, content, unchanged)) throw new Error('This note just changed on disk. Try again.')
  // The note is saved, so a problem with the index must not say otherwise.
  const owner = index
  void tryIndex(() => owner.indexFile(file, content, Math.floor(statSync(file).mtimeMs)))
  notifyTalkDirty()
  notifyIndexChanged()
}

/** Update the index for a file that already changed. The file is what matters
 *  and the index can be rebuilt, so a failure here is only logged. */
async function tryIndex(update: () => void | Promise<void>): Promise<void> {
  try {
    await update()
  } catch (err) {
    console.error('[index] Could not update', err)
  }
}

const countLinks = (edits: LinkEdit[]): Pick<RenamePlan, 'links' | 'notes'> => ({
  links: edits.reduce((sum, edit) => sum + edit.links, 0),
  notes: edits.filter((edit) => edit.links > 0).length
})

/** Write a plan's edits. Returns the notes left alone, by path in the vault. */
async function updateLinks(plan: LinkPlan, root: string): Promise<string[]> {
  const skipped = [...plan.unread]
  for (const edit of plan.edits) {
    await yieldToLoop()
    // Compare bytes, so a file that is not valid UTF-8 is never rewritten.
    const expected = Buffer.from(edit.before)
    const unchanged = (): boolean => readFileSync(edit.path).equals(expected)
    try {
      if (unchanged() && atomicWrite(edit.path, edit.after, unchanged)) await tryIndex(() => indexPath(edit.path))
      else skipped.push(edit.path)
    } catch (err) {
      console.error('[rename] Could not update links in', edit.path, err)
      skipped.push(edit.path)
    }
  }
  return skipped.map((path) => relative(root, path))
}

function closeResearch(): void {
  researchCommands?.close()
  researchCommands = null
}

async function closeVault(): Promise<void> {
  const previousIndex = index
  const previousWatcher = watcher
  index = null
  vaultRoot = null
  closeResearch()
  watcher = null
  for (const ctrl of askAbort.values()) ctrl.abort()
  askAbort.clear()
  for (const ctrl of vaultThemesAbort.values()) ctrl.abort()
  vaultThemesAbort.clear()
  const stopping = distillCommands?.close()
  distillCommands = null
  // Fail any in-flight embed round-trip now — otherwise its `ipcMain.once`
  // listener (and the run awaiting it) would hang until the timeout, or
  // forever if the renderer never replies (e.g. it reloaded mid-run).
  for (const fail of [...pendingEmbeds.values()]) fail(new Error('Vault closed while waiting to embed.'))
  pendingEmbeds.clear()
  shownCandidates.clear()
  shownTwins.clear()
  readingCopies.clear()
  clearBookPreview?.()
  distillRuns?.close()
  distillRuns = null
  previousIndex?.close()
  await Promise.all([previousWatcher?.close(), stopping])
}

async function indexPath(path: string): Promise<void> {
  const target = index
  if (!target) return
  // A checked save can land between a watcher read and its final stat. Index a
  // stable disk revision only, so old bytes never inherit the newer mtime.
  for (let attempt = 0; attempt < 2; attempt++) {
    let content: string
    let mtimeMs: number
    try {
      const before = await fs.stat(path)
      content = await fs.readFile(path, 'utf8')
      if (target !== index) return
      const after = statSync(path)
      if (before.ino !== after.ino || before.dev !== after.dev || before.size !== after.size ||
          before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) continue
      mtimeMs = after.mtimeMs
    } catch (err) {
      if (target === index && !existsSync(path)) target.removeFile(path)
      else if (target === index) console.error('[index] Could not read', path, err)
      return
    }
    target.indexFile(path, content, Math.floor(mtimeMs))
    return
  }
}

/** Tell the renderer the vault's file/dir set changed so it re-lists. */
function notifyVaultChanged(): void {
  mainWindow?.webContents.send('vault:changed')
}

/** Tell the renderer some notes were (re)chunked and need embedding. */
function notifyTalkDirty(): void {
  if (index?.talkOn) mainWindow?.webContents.send('talk:dirty')
}

/** Tell the renderer the index content changed (e.g. a save added a link), so
 *  derived views like the knowledge map can re-query. */
function notifyIndexChanged(): void {
  mainWindow?.webContents.send('index:changed')
}

function notifyVaultThemesChanged(): void {
  mainWindow?.webContents.send('index:vaultThemes:changed')
}

function vaultThemeModel(): string | null {
  const { enabled, embed } = readSettings().talk
  return enabled ? embed.model : null
}

function talkStatus(): TalkStatus {
  const { enabled, embed } = readSettings().talk
  const generation = enabled ? index?.talkGenerationFor(embed.model) ?? null : null
  const counts = index?.talkCounts() ?? { total: 0, pending: 0 }
  return {
    vaultId: index?.id ?? null,
    generation,
    enabled,
    ready: generation !== null,
    total: counts.total,
    pending: counts.pending
  }
}

/** Fill a freshly enabled or rebuilt chunk index from its live note rows. */
async function chunkUnchunkedFiles(target: VaultIndex): Promise<void> {
  const generation = target.talkGeneration
  for (const path of target.knownFiles().keys()) {
    if (target !== index || target.talkGeneration !== generation) return
    if (target.isChunked(path)) continue
    target.chunkIndexedFile(path)
    await yieldToLoop()
  }
}

async function openVault(root: string): Promise<VaultListing> {
  // Read the folder first. If that fails, the vault that is open stays open.
  const listing = await scanVault(root)
  if (vaultRoot === root && (distillCommands?.activeRunId || researchCommands?.hasWork)) return listing
  const previous = vaultRoot
  try {
    await startVault(root, listing)
  } catch (err) {
    await closeVault()
    // The window still shows the vault it came from, so go back to it.
    if (previous && previous !== root) {
      await scanVault(previous).then((before) => startVault(previous, before)).catch(async (again) => {
        console.error('[vault] Could not go back to', previous, again)
        await closeVault()
      })
    }
    throw err
  }
  return listing
}

async function startVault(root: string, listing: VaultListing): Promise<void> {
  await closeVault()
  vaultRoot = root
  index = new VaultIndex(join(root, '.nodebook', 'index.db'))
  const runs = new StagedRunStore(root)
  const target = index
  distillRuns = runs
  distillCommands = new DistillCommands(root, {
    chatConfig: chatProviderConfig,
    budget: distillBudget,
    embedModel: () => readSettings().talk.embed.model,
    version: app.getVersion(),
    makeChat: makeChatModel,
    makeEmbedder: (model, onRuntime) => rendererEmbedder(undefined, model, onRuntime),
    onProgress: (runId, progress) => mainWindow?.webContents.send('distill:progress', runId, progress),
    vaultTriples: () => target.graphRows().triples,
    vaultAliases: () => target.noteAliases(),
    publishRun: (_root, ...args) => runs.create(...args)
  })
  // If talk-to-docs is on, turn the vector layer on *before* the scan so each
  // indexed file is chunked in the same pass (content-hash gated, so unchanged
  // notes on reopen are skipped and never re-embedded).
  if (readSettings().talk.enabled) index.enableTalk()

  // Incremental re-open: skip files whose stored mtime matches the disk (their
  // rows are already correct — re-parsing the whole vault made every open
  // O(vault) instead of O(changed)). mtime 0 in the index means "unknown" and
  // never matches, so those files re-index. When talk is on, an unchanged file
  // is only skipped if its chunks exist (talk may have been enabled elsewhere).
  const known = index.knownFiles()
  for (const f of listing.files) {
    let mtime: number
    try {
      mtime = Math.floor((await fs.stat(f.path)).mtimeMs)
    } catch {
      continue // vanished mid-scan — nothing to index
    }
    const stored = known.get(f.path)
    if (stored !== undefined && stored !== 0 && stored === mtime) {
      if (!index.talkOn || index.isChunked(f.path)) continue
    }
    await indexPath(f.path)
  }
  // Drop rows of files deleted while the app was closed (the watcher only
  // catches deletions that happen while we're running).
  const present = new Set(listing.files.map((f) => f.path))
  for (const p of known.keys()) if (!present.has(p)) index.removeFile(p)
  console.log(`[index] ${root}:`, index.stats())

  // Chokidar reports a deletion 100 ms late, and the file can be back by then.
  // It stays in the index, but look again: if it is deleted before chokidar has
  // reported its return, chokidar reports neither.
  const removeIfGone = (path: string, lookAgain = true): void => {
    if (index !== target) return
    if (!fileNamed(root, path)) {
      void tryIndex(() => target.removeFile(path))
      notifyIndexChanged()
      notifyVaultChanged()
    } else if (lookAgain) setTimeout(removeIfGone, 1000, path, false)
  }

  // When a rename changes only capitals, chokidar reports the new name but no
  // deletion of the old one. Compare all names in one go, at most every 200 ms:
  // a search for every added file would be slow when many arrive at once.
  let comparing: NodeJS.Timeout | undefined
  const removeOldCapitals = (): void => {
    comparing = undefined
    if (index !== target) return
    const seen = new Map<string, string>()
    for (const path of target.knownFiles().keys()) {
      const twin = seen.get(path.toLowerCase())
      if (twin) [twin, path].forEach((name) => removeIfGone(name, false))
      seen.set(path.toLowerCase(), path)
    }
  }
  const indexFromDisk = (path: string): void => {
    void indexPath(path).then(() => {
      notifyTalkDirty()
      notifyIndexChanged()
      comparing ??= setTimeout(tryIndex, 200, removeOldCapitals)
    }).catch((err) => console.error('[index] Could not index', path, err))
  }

  // Watch for external edits. Ignore dotfiles/dirs *relative to the vault*
  // (covers .nodebook/ + .git/ without killing the watcher for a vault that
  // itself lives under a dotted ancestor like ~/.local/share/notes).
  watcher = chokidar.watch(root, {
    ignored: ignoredInVault(root),
    ignoreInitial: true,
    awaitWriteFinish: { stabilityThreshold: 150, pollInterval: 50 }
  })
  watcher
    .on('add', (p: string) => {
      if (MD_EXT.test(p)) indexFromDisk(p)
      notifyVaultChanged()
    })
    .on('change', (p: string) => {
      if (MD_EXT.test(p)) {
        // Tell the renderer which note changed so a clean open buffer can
        // reload (it compares content, so our own save echoes are a no-op).
        mainWindow?.webContents.send('file:changed', p)
        indexFromDisk(p)
      }
    })
    .on('unlink', (p: string) => {
      if (MD_EXT.test(p)) removeIfGone(p)
      else notifyVaultChanged()
    })
    .on('addDir', notifyVaultChanged)
    .on('unlinkDir', notifyVaultChanged)
}

// Bridge distill's embedding to the renderer's WASM embedder. The embedder lives
// in the renderer (the same one "talk" uses); main owns the run db + chat. One
// request/response round-trip per batch, correlated by a sequence id.
//
// A paused batch can still reply after Resume starts. Give each embedder a fresh
// token so its first batch cannot consume the previous attempt's reply.
function rendererEmbedder(timeoutMs = 5 * 60_000, model?: string, onRuntime?: (info: { model?: string; engineVersion?: string }) => void): DistillEmbedder {
  const token = randomUUID()
  let seq = 0
  return {
    embed(texts: string[], signal?: AbortSignal): Promise<Float32Array[]> {
      const id = ++seq
      const channel = `distill:embed:res:${token}:${id}`
      return new Promise((resolve, reject) => {
        if (!mainWindow) {
          reject(new Error('No window available to embed with'))
          return
        }
        if (signal?.aborted) {
          reject(new Error('Distill cancelled while embedding.'))
          return
        }
        const cleanup = (): void => {
          clearTimeout(timer)
          ipcMain.removeListener(channel, onReply)
          pendingEmbeds.delete(channel)
          signal?.removeEventListener('abort', onAbort)
        }
        // Cancel must not wait out an in-flight batch: drop the pending promise
        // now (same cleanup as the timeout) — a late renderer reply finds no
        // listener and is ignored.
        const onAbort = (): void => {
          cleanup()
          reject(new Error('Distill cancelled while embedding.'))
        }
        const onReply = (_e: unknown, vectors: number[][], err?: string, info?: { model?: string; engineVersion?: string }): void => {
          cleanup()
          if (err) reject(new Error(err))
          else {
            try {
              if (info) onRuntime?.(info)
              resolve(vectors.map((v) => Float32Array.from(v)))
            } catch (error) { reject(error) }
          }
        }
        const timer = setTimeout(
          () => {
            cleanup()
            reject(
              new Error(
                `Timed out waiting for the renderer to embed a batch (${Math.round(timeoutMs / 1000)} s) — it may have reloaded.`
              )
            )
          },
          timeoutMs
        )
        pendingEmbeds.set(channel, (err) => {
          cleanup()
          reject(err)
        })
        signal?.addEventListener('abort', onAbort)
        ipcMain.once(channel, onReply)
        mainWindow.webContents.send('distill:embed:req', token, id, texts, model)
      })
    }
  }
}

/**
 * How much a run may read at a time, and how many calls it may spend: the chat
 * model's declared prompt budget (or the user's `contextTokens`) plus the two
 * `[distill]` knobs. The estimate and the run ask the same question here, so
 * the plan the user is shown is the plan the run follows.
 */
function distillBudget(): { inputBudget: number; windowSize: number; maxCalls: number } {
  const s = readSettings()
  const cfg = chatProviderConfig()
  return {
    inputBudget: cfg ? inputBudgetFor(cfg) : DEFAULT_INPUT_BUDGET,
    windowSize: s.distill.windowSize,
    maxCalls: s.distill.maxCalls
  }
}

function registerIpc(): void {
  clearBookPreview = registerBookIpc(
    () => vaultRoot && distillRuns ? { root: vaultRoot, owner: distillRuns } : null, () => mainWindow
  )
  registerPictureIpc(() => mainWindow)
  ipcMain.on('window:close-ready', (event) => {
    if (event.sender === mainWindow?.webContents) closeReady = true
  })

  ipcMain.on('window:close-response', (event, approved: boolean) => {
    const request = pendingClose
    if (!request || event.sender !== request.window.webContents) return
    pendingClose = null
    if (approved !== true) return
    closeApproved = request.window
    if (request.quit) app.quit()
    else request.window.close()
  })

  ipcMain.handle('vault:pick', async (): Promise<string | null> => {
    const res = await dialog.showOpenDialog(mainWindow ?? undefined!, {
      properties: ['openDirectory'],
      title: 'Open vault'
    })
    if (res.canceled || res.filePaths.length === 0) return null
    // Canonicalize so the scan, the chokidar watcher, and file paths all agree
    // (macOS /var → /private/var). Otherwise a file can be indexed twice.
    return realpathSync(res.filePaths[0])
  })

  ipcMain.handle('vault:open', (_e, root: string) => {
    addRecent(root) // remember it for File ▸ Open Recent, then refresh the menu
    refreshAppMenu()
    return openVault(root)
  })

  // The renderer reports which actions apply so the menu can grey out the rest;
  // rebuild only when the state actually changes (note switches are frequent).
  ipcMain.on('menu:state', (_e, s: MenuState) => {
    if (
      s.hasVault === menuState.hasVault &&
      s.hasNote === menuState.hasNote &&
      s.canMark === menuState.canMark &&
      s.canSave === menuState.canSave &&
      s.canAsk === menuState.canAsk &&
      s.distilling === menuState.distilling &&
      s.canGoBack === menuState.canGoBack &&
      s.canGoForward === menuState.canGoForward &&
      s.hasHeading === menuState.hasHeading
    )
      return
    menuState = s
    refreshAppMenu()
  })

  ipcMain.handle('vault:list', (_e, root: string) => scanVault(root))

  // Create a new (possibly empty) vault folder via a directory dialog.
  ipcMain.handle('vault:create', async (): Promise<string | null> => {
    const res = await dialog.showOpenDialog(mainWindow ?? undefined!, {
      title: 'New vault',
      buttonLabel: 'Create / Open',
      properties: ['openDirectory', 'createDirectory']
    })
    if (res.canceled || res.filePaths.length === 0) return null
    return realpathSync(res.filePaths[0])
  })

  // Create a new note inside dirPath (must be under the open vault). Returns the
  // new absolute path, or null on a bad name / collision.
  ipcMain.handle('fs:createFile', async (_e, dirPath: string, name: string, text?: string): Promise<string | null> => {
    const note = vaultRoot && createNote(vaultRoot, dirPath, name, text)
    if (!note) return null
    await tryIndex(() => index?.indexFile(note.path, note.content, 0))
    return note.path
  })

  // Create a new folder inside dirPath (must be under the open vault).
  ipcMain.handle('fs:createDir', async (_e, dirPath: string, name: string): Promise<string | null> => {
    return vaultRoot && createFolder(vaultRoot, dirPath, name)
  })

  // Count the links a rename would change, so the reader can decide first.
  ipcMain.handle('fs:planRename', async (_e, oldPath: string, newName: string): Promise<RenamePlan | null> => {
    const target = await renameDestination(oldPath, newName)
    if (!target || !vaultRoot) return null
    const plan = await planLinks(vaultRoot, oldPath, target)
    return { ...countLinks(plan.edits), broken: plan.broken }
  })

  // Rename a file or folder within its parent, then update links if asked. Once
  // the rename lands this never throws: notes that could not be updated are named
  // in the result.
  ipcMain.handle(
    'fs:rename',
    async (_e, oldPath: string, newName: string, withLinks: boolean): Promise<RenameResult | null> => {
      const root = vaultRoot
      const owner = index
      if (!root || !owner) return null
      return queueDistillWrite(root, async () => {
        const newPath = await renameDestination(oldPath, newName)
        if (!newPath) return null
        const before = await notesAt(oldPath)
        const plan = withLinks ? await planLinks(root, oldPath, newPath) : null
        if (index !== owner) throw new Error('The vault changed.')
        // Folders can change while links are counted, so look again just before moving.
        if (!reallyWithinRoot(root, oldPath) || !moveUnlessTaken(oldPath, newPath)) return null
        for (const path of before) {
          await tryIndex(() => { if (index === owner) owner.removeFile(path) })
          await tryIndex(() => indexPath(newPath + path.slice(oldPath.length)))
        }
        const skipped = plan ? await updateLinks(plan, root) : []
        notifyVaultChanged()
        notifyIndexChanged()
        notifyTalkDirty()
        return { path: newPath, skipped, broken: plan?.broken ?? 0 }
      })
    }
  )

  // The same two steps for a heading. Both throw a reason the reader can act on.
  ipcMain.handle(
    'fs:planHeadingRename',
    async (_e, path: string, text: string, heading: HeadingRef, words: string): Promise<HeadingRenamePlan> => {
      if (!vaultRoot || !withinVault(path)) throw new Error('The note is not in the open vault.')
      const { note, edits, broken, wrong, twin } = await planHeading(vaultRoot, path, text, heading, words)
      return { ...countLinks([note, ...edits]), broken, wrong, twin }
    }
  )

  // The note with the heading comes first, in one write with its own links. If
  // that fails nothing has changed. After it, notes left alone are only named.
  ipcMain.handle(
    'fs:renameHeading',
    async (
      _e, path: string, text: string, heading: HeadingRef, words: string, withLinks: boolean
    ): Promise<HeadingRenameResult> => {
      const root = vaultRoot
      const owner = index
      if (!root || !owner) throw new Error('No vault is open.')
      return queueDistillWrite(root, async () => {
        const plan = withLinks ? await planHeading(root, path, text, heading, words) : null
        if (index !== owner) throw new Error('The vault changed.')
        editNote(path, (current) => {
          if (current !== text) throw new Error('The note changed. Try again.')
          return plan ? plan.note.after : renameHeading(path, current, heading, words).content
        })
        const skipped = plan ? await updateLinks(plan, root) : []
        notifyIndexChanged()
        notifyTalkDirty()
        return { skipped, broken: plan?.broken ?? 0, wrong: plan?.wrong ?? 0 }
      })
    }
  )

  // Delete a file or folder by moving it to the system Trash (recoverable —
  // never a permanent rm). Updates the index. Returns success; false means
  // nothing was deleted (the renderer tells the user).
  ipcMain.handle('fs:delete', async (_e, target: string): Promise<boolean> => {
    if (!withinVault(target) || target === vaultRoot) return false
    let stat
    try {
      stat = await fs.stat(target)
    } catch {
      return false
    }
    // Collect the notes to de-index BEFORE the move empties the folder.
    const under = stat.isDirectory() ? await markdownUnder(target) : [target]
    try {
      await shell.trashItem(target)
    } catch {
      return false // no trash available — leave the files alone
    }
    for (const p of under) {
      index?.removeFile(p)
    }
    notifyVaultChanged()
    return true
  })

  ipcMain.handle('file:read', (_e, path: string) => {
    if (!isAccessibleFile(path)) throw new Error('Access denied: path outside the vault')
    return fs.readFile(path, 'utf8')
  })

  ipcMain.handle(
    'file:save',
    (_e, path: string, content: string, expected: string | null): SaveFileResult => {
      if (!isAccessibleFile(path)) throw new Error('Access denied: path outside the vault')
      if (typeof content !== 'string' || (expected !== null && typeof expected !== 'string')) {
        throw new Error('A checked save requires the editor text and its disk baseline')
      }
      // Check the editor's own baseline, so a separate read of the same note
      // cannot authorize an overwrite. Keep check and write in one main turn.
      const onDisk = readDiskVersion(path)
      if (onDisk !== expected && onDisk !== content) return { status: 'conflict', content: onDisk }
      if (onDisk !== content) {
        const written = onDisk === null
          ? writeNew(path, content) : atomicWrite(path, content, () => readDiskVersion(path) === expected)
        const now = written ? content : readDiskVersion(path)
        if (now !== content) return { status: 'conflict', content: now }
      }
      if (index && withinVault(path)) {
        try {
          index.indexFile(path, content, Math.floor(statSync(path).mtimeMs))
          notifyTalkDirty()
          notifyIndexChanged()
        } catch (err) {
          // The save landed; the watcher can catch up with the derived index.
          console.error('[index] Could not index saved file:', err)
        }
      }
      return { status: 'saved' }
    }
  )

  // Relation-typing bridge: name an untyped link by appending a `key:: value`
  // field to the *source note* (the source of truth), then re-index. Editing the
  // map edits the notes — never a separate map file. `target` is the linked
  // note's path, or the link text when that note does not exist.
  ipcMain.handle(
    'index:typeRelation',
    async (_e, sourcePath: string, relation: string, target: string) => {
      const rel = relation.trim()
      if (!isFieldName(rel)) throw new Error('Invalid relation name')
      editNote(sourcePath, (current, root, owner) => {
        const link = withinVault(target) && existsSync(target)
          ? linkText(target, sourcePath, root, owner.linkResolver()) : target
        if (!link) throw new Error('No link can name that note.')
        const end = current.includes('\r\n') ? '\r\n' : '\n'
        const sep = current.length === 0 || current.endsWith('\n') ? '' : end
        return `${current}${sep}${rel}:: [[${link}]]${end}`
      })
      return true
    }
  )

  // Older notes worth reading again. The window says which day it is.
  ipcMain.handle('index:revisitNotes', (_e, today: string) => index?.revisitNotes(today, isResearchPage) ?? [])

  ipcMain.handle('index:revisitDue', (_e, today: string) => index?.revisitDue(today) ?? false)

  // Keep an answer in the note's own header: bring it back later, or never.
  ipcMain.handle('index:answerRevisit', (_e, path: string, stamp: string, today: string, keep: boolean) => {
    editNote(path, (current) => {
      if (textStamp(current) !== stamp) throw new Error('It changed since this list was made. Read it again first.')
      const content = writeAnswer(current, nextAnswer(readAnswer(current), today, keep))
      if (content === null) throw new Error('Nodebook cannot safely change the block of properties at its top.')
      return content
    })
  })

  ipcMain.handle('index:backlinks', (_e, target: string) => index?.backlinks(target) ?? [])

  ipcMain.handle('index:backlinksToFile', (_e, path: string) => index?.backlinksToFile(path) ?? [])

  ipcMain.handle('index:outbound', (_e, sourceFile: string) => index?.outbound(sourceFile) ?? [])

  // The notes a confirmed `same_as::` made one thing with this one. The renderer
  // only ever asks about the note it has open, so the path is checked like any
  // other path it hands us.
  ipcMain.handle('index:sameAs', (_e, path: string) =>
    index && withinVault(path) ? index.sameAs(path) : []
  )

  ipcMain.handle('index:searchFigures', async (_e, query: string) => {
    const owner = index
    const root = vaultRoot
    if (!root || !owner || typeof query !== 'string') return []
    const hits = await searchFigureSources(root, owner.figureSourceCandidates(query), query)
    return owner === index ? hits : []
  })
  ipcMain.handle('index:search', (_e, query: string) => index?.search(query) ?? [])
  ipcMain.handle('index:queryNotes', (_e, query: NoteQuery) => {
    // A list still on screen must never show the notes of the next vault.
    if (!index || !withinVault(query.from)) throw new Error('That vault is no longer open.')
    return index.queryNotes(query)
  })

  ipcMain.handle('index:noteNames', () => index?.noteNames() ?? [])
  ipcMain.handle('index:noteAliases', () => index?.noteAliases() ?? [])
  ipcMain.handle('index:notePreview', (_e, path: string, runId?: string) => {
    if (runId === undefined) return index?.notePreview(path) ?? ''
    if (!vaultRoot || !distillRuns) return ''
    const reading = readingCopies.status(vaultRoot, runId, path)
    if (reading?.kind === 'source') {
      if (!reading.copy) return 'Open this source and locate the original file to recover its text.'
      const { summary, quotes } = noteGist(reading.copy.text.slice(0, 12000), 220)
      return summary || quotes[0] || ''
    }
    return distillRuns.notePreview(runId, path)
  })

  ipcMain.handle(
    'index:graph',
    (_e, focusPath: string | null, opts?: GraphOptions) =>
      index?.graph(focusPath, opts) ?? {
        nodes: [],
        edges: [],
        hiddenSources: 0,
        ambiguousTargets: 0
      }
  )

  ipcMain.handle('index:vaultThemes', async (e, root: string, id: string) => {
    const target = index
    if (!target || root !== vaultRoot) return null
    const key = `${e.sender.id}:${id}`
    if (vaultThemesAbort.has(key)) return null
    const controller = new AbortController()
    vaultThemesAbort.set(key, controller)
    try {
      while (target === index && !controller.signal.aborted) {
        const model = vaultThemeModel()
        const data = await target.vaultThemes(root, model, controller.signal)
        if (target === index && model === vaultThemeModel()) return data
      }
      return null
    } finally {
      vaultThemesAbort.delete(key)
    }
  })
  ipcMain.on('index:vaultThemes:cancel', (e, id: string) => {
    vaultThemesAbort.get(`${e.sender.id}:${id}`)?.abort()
  })

  // Suggest what an outline is missing. A newer request with the same id stops
  // the one before it. Null means it was stopped.
  ipcMain.handle('index:suggestOutline', async (
    e, root: string, id: string, { centre, outline, runId, more }: OutlineRequest
  ): Promise<OutlinePreview | null> => {
    const target = index
    if (!target || !distillRuns || root !== vaultRoot) return null
    const key = `outline:${e.sender.id}:${id}`
    vaultThemesAbort.get(key)?.abort()
    const controller = new AbortController()
    vaultThemesAbort.set(key, controller)
    try {
      if (runId !== undefined) {
        const rows = distillRuns.rows(runId)
        const start = centre ?? rows.files.find(({ kind }) => kind === 'document')?.path
        const blocked = readMergeManifest(root, runId)?.complete
          ? 'These notes are merged. Start from one of them in the vault to save an outline.' : NOT_MERGED
        const found = await suggestFromRows(runDir(root, runId), rows, { centre: start, more }, controller.signal)
        return found && target === index ? { ...found, base: '', blocked } : null
      }
      const { text, blocked } = outline === undefined ? { text: '', blocked: undefined } : readOutlineFile(root, outline)
      const options = { centre, more, ...(outline === undefined ? {} : { outline: { path: outline, text } }) }
      const found = await target.suggestOutline(root, vaultThemeModel(), options, controller.signal)
      return found && target === index ? { ...found, base: text, ...(blocked ? { blocked } : {}) } : null
    } finally {
      if (vaultThemesAbort.get(key) === controller) vaultThemesAbort.delete(key)
    }
  })
  ipcMain.on('index:suggestOutline:cancel', (e, id: string) => {
    vaultThemesAbort.get(`outline:${e.sender.id}:${id}`)?.abort()
  })

  // Add the ticked notes to an outline, or make a new one with them.
  ipcMain.handle('index:saveOutline', async (_e, root: string, request: SaveOutlineRequest): Promise<SaveOutlineResult> => {
    const target = index
    const vault = target && root === vaultRoot ? await readVault(root) : null
    if (!vault || target !== index) return { status: 'refused', reason: 'That vault is no longer open.' }
    const result = saveOutline({ root, contents: vault.contents, paths: vault.paths, replace: atomicWrite }, request)
    if (result.status === 'changed' && result.notes) {
      // The next suggestion comes from the index, which can be a moment behind.
      for (const { path } of request.notes) if (vault.contents.has(path)) await tryIndex(() => indexPath(path))
    }
    if (result.status === 'saved' && result.added) {
      await tryIndex(() => indexPath(result.path))
      if ('name' in request.file) notifyVaultChanged()
      notifyTalkDirty()
      notifyIndexChanged()
    }
    return result
  })

  // --- Talk to docs -------------------------------------------------------
  ipcMain.handle('talk:status', () => talkStatus())

  // Turn on (or resume) the feature: persist the flag, load the vector layer,
  // record the model's dims + configured model id (a model swap gates the
  // stored embeddings exactly like a dims change — see VectorStore.setDims),
  // and chunk any not-yet-chunked notes.
  ipcMain.handle(
    'talk:enable',
    async (_e, vaultId: string, model: string, dims: number): Promise<TalkStatus> => {
      const target = index
      if (!target || target.id !== vaultId) return talkStatus()
      if (model !== readSettings().talk.embed.model)
        throw new Error('The embedding model changed.')
      if (!Number.isSafeInteger(dims) || dims <= 0) throw new Error('Invalid embedding dimension.')
      const previous = target.talkGenerationFor(model)
      const path = ensureSettingsFile()
      const text = setTalkEnabled(readText(path), true) // throws before anything changes
      target.enableTalk()
      target.setEmbedDims(dims, model)
      atomicWrite(path, text)
      if (previous !== target.talkGenerationFor(model)) notifyVaultThemesChanged()
      await chunkUnchunkedFiles(target)
      return talkStatus()
    }
  )

  // Turn off + drop the derived embeddings/chunks (rebuildable by re-enabling).
  ipcMain.handle('talk:disable', (): TalkStatus => {
    const path = ensureSettingsFile()
    // All or nothing: the setting is saved first, and comes back if the vectors have to
    // stay. That can take a while, so whatever else the file says by then is kept. When
    // the reader already saved it in the settings, that stands.
    const before = readText(path)
    const off = setTalkEnabled(before, false)
    if (off !== before) atomicWrite(path, off)
    try {
      index?.disableTalk()
    } catch (err) {
      if (off !== before) atomicWrite(path, setTalkEnabled(readText(path), true))
      throw err
    }
    notifyVaultThemesChanged()
    return talkStatus()
  })

  ipcMain.handle('talk:pending', (_e, generation: string, limit: number) => {
    const { enabled, embed } = readSettings().talk
    return enabled && generation === index?.talkGenerationFor(embed.model)
      ? index.talkPending(generation, limit)
      : []
  })

  ipcMain.handle(
    'talk:putEmbeddings',
    (_e, generation: string, rows: { id: number; vector: number[] }[]): TalkStatus => {
      const { enabled, embed } = readSettings().talk
      let changed = false
      if (enabled && generation === index?.talkGenerationFor(embed.model))
        changed = index.putEmbeddings(generation, rows.map((r) => ({
          id: r.id, vector: Float32Array.from(r.vector)
        })))
      const status = talkStatus()
      if (changed && status.pending === 0) notifyVaultThemesChanged()
      return status
    }
  )

  ipcMain.handle('talk:search', (_e, query: string, generation: string, vector: number[]) => {
    const { enabled, embed } = readSettings().talk
    const current = enabled && generation === index?.talkGenerationFor(embed.model)
    return index?.talkSearch(query, current ? Float32Array.from(vector) : null) ?? []
  })

  ipcMain.handle('talk:neighbors', (_e, focusPath: string, k?: number) =>
    index?.talkNeighbors(focusPath, k, readSettings().talk.relatedMinScore) ?? []
  )

  ipcMain.handle('talk:canAsk', () => chatProviderConfig() !== null)

  ipcMain.on('talk:ask:cancel', (e, id: string) => {
    askAbort.get(`${e.sender.id}:${id}`)?.abort()
  })

  ipcMain.handle('talk:ask', async (e, req: AskRequest): Promise<AskResult> => {
    const target = index
    if (!target || !vaultRoot || req.vaultId !== target.id) throw new Error('The vault changed.')
    const cfg = chatProviderConfig()
    if (!cfg) throw new Error('Set a chat provider in Settings to use Ask.')

    const key = `${e.sender.id}:${req.id}`
    if (askAbort.has(key)) throw new Error('This Ask request is already running.')
    const controller = new AbortController()
    askAbort.set(key, controller)
    const send = (token: string): void => {
      if (!e.sender.isDestroyed()) e.sender.send('talk:ask:token', req.id, token)
    }
    try {
      const { enabled, embed } = readSettings().talk
      const vector = enabled && req.generation === target.talkGenerationFor(embed.model) && req.vector.length
        ? Float32Array.from(req.vector)
        : null
      const chunks = authoredAskPassages(vaultRoot, target.talkRetrieve(req.question, vector))
      const { prompt, citations } = packAskContext(req.question, vaultRoot, chunks, inputBudgetFor(cfg))
      if (!citations.length) return { answer: NO_ASK_EVIDENCE, citations }
      const model = makeChatModel(cfg)
      let answer = ''
      for await (const token of model.chat({
        system: ASK_SYSTEM,
        messages: [{ role: 'user', content: prompt }],
        signal: controller.signal
      })) {
        controller.signal.throwIfAborted()
        answer += token
        send(token)
      }
      controller.signal.throwIfAborted()
      return { answer, citations }
    } finally {
      if (askAbort.get(key) === controller) askAbort.delete(key)
    }
  })

  ipcMain.handle('talk:semanticEdges', (_e, paths: string[], k?: number) =>
    index?.talkSemanticEdges(paths, k, readSettings().talk.relatedMinScore) ?? []
  )

  ipcMain.handle('research:run', (event, id: string, request: ResearchRequest, expectedRoot: string) => {
    if (!vaultRoot || expectedRoot !== vaultRoot) throw new Error('Open the intended vault before researching.')
    if (!researchCommands) {
      const chat = readSettings().talk.chat
      const command = chat.provider === 'codex-cli' ? chat.command : undefined
      researchCommands = new ResearchCommands(vaultRoot, codexResearchDependencies(command))
    }
    const owner = researchCommands
    return owner.run(id, request, progress => {
      if (researchCommands === owner && !event.sender.isDestroyed()) event.sender.send('research:progress', id, progress)
    })
  })
  ipcMain.handle('research:save', (_event, id: string) => {
    if (!researchCommands) throw new Error('Open the research preview before saving.')
    return researchCommands.save(id)
  })
  ipcMain.handle('research:cancel', (_event, id: string) => researchCommands?.cancel(id))
  ipcMain.handle('research:discard', (_event, id: string) => researchCommands?.discard(id))

  // Distill keeps the picked path private and hands the renderer an opaque ID.
  ipcMain.handle('distill:pick', async (): Promise<DistillDocument | null> => {
    const owner = distillCommands
    const res = await dialog.showOpenDialog(mainWindow ?? undefined!, {
      title: 'Distill a document',
      properties: ['openFile'],
      filters: [
        {
          name: 'Documents',
          extensions: ['pdf', 'epub', 'docx', 'html', 'htm', 'xhtml', 'md', 'markdown', 'txt', 'text']
        }
      ]
    })
    if (res.canceled || res.filePaths.length === 0 || owner !== distillCommands) return null
    return owner?.pickDocument(res.filePaths[0]) ?? null
  })

  function openDistillCommands(): DistillCommands {
    if (!distillCommands) throw new Error('Open a vault first.')
    return distillCommands
  }

  ipcMain.handle('distill:pickVault', () => openDistillCommands().pickVault())

  ipcMain.handle('distill:vaultEvidence', (_e, selector: string, start: number, end: number, quote: string): DistillVaultEvidence | null =>
    vaultRoot ? readVaultCitation(vaultRoot, selector, start, end, quote) : null)

  ipcMain.handle('distill:discardPick', (_e, docId: string) => distillCommands?.discardPick(docId))

  // e2e only: the native dialog can't be driven from a spec, so tests register
  // a path directly. Guarded by NODEBOOK_E2E so a shipped build has no such door.
  ipcMain.handle('distill:registerPath', (_e, absPath: string): string => {
    if (!process.env.NODEBOOK_E2E) throw new Error('Not available.')
    return openDistillCommands().pickDocument(absPath).id
  })

  ipcMain.handle('distill:estimate', (_e, docId: string, focus?: string, encoding?: string, fromPreparedId?: string, sampleCalls?: number) =>
    openDistillCommands().estimate(docId, { focus, encoding, fromPreparedId, sampleCalls }))
  ipcMain.handle('distill:run', (_e, docId: string, focus?: string, encoding?: string, preparedId?: string, readingMode?: DistillReadingMode) =>
    openDistillCommands().run(docId, { focus, encoding, preparedId, readingMode }))
  ipcMain.handle('distill:resume', (_e, runId: string) => openDistillCommands().resume(runId))
  ipcMain.handle('distill:cancel', (_e, runId: string) => distillCommands?.cancel(runId))

  // Distill views default to SHOWING the source-document node (the vault map
  // hides it): the book is a run's anchor, and a fresh run's notes may have no
  // other edges yet — hiding it there can render the map empty. An explicit
  // showSources still wins (the 📕 toggle).
  const distillOpts = (opts?: GraphOptions): GraphOptions => ({
    ...opts,
    showSources: opts?.showSources ?? true
  })

  ipcMain.handle(
    'distill:graph',
    (
      _e,
      runId: string,
      focus: string | null,
      opts?: GraphOptions
    ) =>
      distillRuns?.graph(runId, focus ?? null, distillOpts(opts)) ?? {
        nodes: [],
        edges: [],
        hiddenSources: 0,
        ambiguousTargets: 0
      }
  )

  ipcMain.handle('distill:bookOverview', (_e, runId: string) =>
    distillRuns?.bookOverview(runId) ?? null
  )
  ipcMain.handle('distill:bookTheme', (_e, runId: string, themeId: string | null) =>
    distillRuns?.themeDetails(runId, themeId) ?? null
  )
  ipcMain.handle('distill:bookLink', (_e, runId: string, source: string, target: string) =>
    distillRuns?.linkEvidence(runId, source, target) ?? null
  )
  ipcMain.handle('distill:themeGraph', (_e, runId: string, themeId: string | null, cap?: number) =>
    distillRuns?.themeGraph(runId, themeId, cap) ?? {
      nodes: [],
      edges: [],
      total: 0,
      hiddenSources: 0,
      ambiguousTargets: 0
    }
  )

  // Overlay: the vault + this run, unioned live (no writes) — the "how they'd
  // play together" preview. Built from raw rows of both indexes.
  ipcMain.handle(
    'distill:overlayGraph',
    (
      _e,
      runId: string,
      focus: string | null,
      opts?: GraphOptions
    ) => {
      if (!index || !distillRuns)
        return { nodes: [], edges: [], hiddenSources: 0, ambiguousTargets: 0 }
      return overlayGraph(index.graphRows(), distillRuns.rows(runId), focus ?? null, distillOpts(opts))
    }
  )

  ipcMain.handle('distill:listRuns', () => distillCommands?.listRuns() ?? [])

  ipcMain.handle('distill:remove', (_e, runId: string) => {
    const root = vaultRoot
    const owner = distillRuns
    if (!root || !owner) return
    return queueDistillWrite(root, () => {
      if (owner !== distillRuns) throw new Error('The vault changed.')
      if (distillCommands?.activeRunId === runId) throw new Error('Pause this run before discarding it.')
      owner.remove(runId)
    })
  })

  // Read ONE staged note, for the read-only pane that lets you check a run
  // before merging it. The selector is scoped to the run's own `notes/` dir.
  ipcMain.handle('distill:readNote', (_e, runId: string, note: string) => {
    if (!vaultRoot || !distillRuns) return null
    const file = distillRuns.readNote(runId, note)
    if (!file) return null
    return { ...file, reading: readingCopies.status(vaultRoot, runId, note) }
  })

  ipcMain.handle('distill:figures', async (_e, path: string, runId?: string) => {
    const root = vaultRoot
    const owner = distillRuns
    if (!root || !owner) return []
    const figures = await resolveNoteFigures(root, path, runId)
    return owner === distillRuns ? figures : []
  })
  ipcMain.handle('distill:figureBytes', (_e, path: string, id: string, runId?: string) => {
    const figure = vaultRoot && resolveNoteFigureBytes(vaultRoot, path, id, runId)
    return figure ? { bytes: figure.bytes, mime: figure.mime } : null
  })

  ipcMain.handle('distill:locateReadingCopy', (_e, runId: string, note: string) => {
    if (!vaultRoot) throw new Error('Open a vault first.')
    return readingCopies.locate(vaultRoot, runId, note, async () => {
      const result = await dialog.showOpenDialog(mainWindow ?? undefined!, {
        title: 'Locate original',
        properties: ['openFile'],
        filters: [{ name: 'Text and Markdown', extensions: READING_COPY_EXTENSIONS }]
      })
      return result.canceled ? null : result.filePaths[0] ?? null
    })
  })
  ipcMain.handle('distill:chooseReadingCopy', (_e, id: string, encoding?: string) =>
    readingCopies.choose(id, encoding)
  )
  ipcMain.handle('distill:saveReadingCopy', (_e, id: string) => readingCopies.save(id))
  ipcMain.handle('distill:discardReadingCopy', (_e, id: string) => readingCopies.discard(id))

  // What merging this run would do, decided before a byte is written: which
  // notes are new, which the vault already holds verbatim, and which share a
  // name with a DIFFERENT note of yours (and so get saved beside it). Main
  // recomputes this at merge time too — the renderer only sends confirmations.
  // The plan is recomputed at merge time (the vault may have changed since the
  // dialog); only what the dialog showed is carried over (see `shownCandidates`
  // and `shownTwins` above).
  const planMergeFor = async (runId: string, mode: 'show' | 'merge'): Promise<DistillMergePlan> => {
    if (!vaultRoot || !index) throw new Error('Open a vault first.')
    const raw = readRunMeta(vaultRoot, runId)?.source ?? readRunJson(vaultRoot, runId)?.file ?? runId
    const title = sourceNoteName(raw)
    // The document itself is not planned like a note: it goes to `Sources/`,
    // once, whichever run brought it (see artifact.mergeRun).
    const staged = readRunNotes(vaultRoot, runId).filter(
      (n) => n.name.toLowerCase() !== title.toLowerCase()
    )
    // Every note name anywhere in the vault; hashes only where a name actually
    // clashes, so planning a merge doesn't read the whole vault off disk.
    const wanted = new Set(staged.map((n) => n.name.toLowerCase()))
    const names = new Set<string>()
    const hashByName = new Map<string, string>()
    for (const p of index.knownFiles().keys()) {
      const name = basename(p).replace(/\.md$/i, '')
      names.add(name)
      if (!wanted.has(name.toLowerCase()) || hashByName.has(name)) continue
      try {
        hashByName.set(name, contentHash(readFileSync(p)))
      } catch {
        /* unreadable — treat as a collision, which is the cautious answer */
      }
    }
    const entries = mergePlan(staged, { names, hashByName }, title)
    let pairs: Map<string, string>
    if (mode === 'show') {
      pairs = await findSameAsCandidates(runId, staged, entries)
      shownCandidates.set(runId, pairs)
    } else {
      pairs = shownCandidates.get(runId) ?? new Map()
      shownCandidates.delete(runId)
    }
    for (const e of entries) {
      const twin = pairs.get(e.name)
      if (twin && e.action === 'new' && names.has(twin)) e.sameAsCandidate = twin
    }
    if (mode === 'show') {
      const twins = new Map<string, string>()
      for (const e of entries) {
        const twin = twinOf(e)
        if (twin) twins.set(e.name, twin)
      }
      shownTwins.set(runId, twins)
    }
    return { sourceTitle: title, entries }
  }

  // A `new` note that means the same as a note you already have, under another
  // name (`distill/sameAs.ts`): proposed, never applied. Only when talk is on —
  // the vault's note vectors ARE the talk index — and never fatal: a merge must
  // go ahead without suggestions rather than not at all. The staged notes are
  // embedded the way the index embeds a note (chunk → embedText → mean), through
  // the renderer's own embedder, so both sides use one model.
  const findSameAsCandidates = async (
    runId: string,
    staged: { name: string; content: string }[],
    entries: DistillMergePlan['entries']
  ): Promise<Map<string, string>> => {
    const out = new Map<string, string>()
    if (!index) return out
    const vault = index.talkNoteVectors()
    if (vault.size === 0) return out
    const fresh = new Set(entries.filter((e) => e.action === 'new').map((e) => e.name))
    const notes = staged.filter((n) => fresh.has(n.name))
    if (notes.length === 0) return out
    try {
      // A short deadline: the dialog is waiting on this, and a renderer that
      // cannot embed within it gets a plan without proposals, not a stall.
      const embedder = rendererEmbedder(30_000)
      const texts: string[] = []
      const spans: { name: string; from: number; to: number }[] = []
      for (const n of notes) {
        const from = texts.length
        for (const c of chunkMarkdown(n.content)) texts.push(embedText(c))
        spans.push({ name: n.name, from, to: texts.length })
      }
      const vectors: Float32Array[] = []
      for (let i = 0; i < texts.length; i += 64) vectors.push(...(await embedder.embed(texts.slice(i, i + 64))))
      const run: NoteVec[] = []
      for (const s of spans) {
        const vec = noteVector(vectors.slice(s.from, s.to))
        if (vec) run.push({ id: s.name, vec })
      }
      const vaultVecs: NoteVec[] = [...vault].map(([path, vec]) => ({ id: path, vec }))
      const width = run[0]?.vec.length ?? 0
      if (width > 0 && vaultVecs[0] && vaultVecs[0].vec.length !== width) {
        console.warn(
          `[distill] same-as candidates skipped: the run's vectors are ${width} wide, the vault's ${vaultVecs[0].vec.length} — different embedding models`
        )
        return out
      }
      const pairs = await sameAsCandidatesYielding(run, vaultVecs, readSettings().talk.relatedMinScore)
      for (const [name, path] of pairs) out.set(name, noteName(path))
    } catch (err) {
      console.warn('[distill] same-as candidates skipped:', err instanceof Error ? err.message : err)
    }
    return out
  }

  ipcMain.handle('distill:mergePlan', (_e, runId: string): Promise<DistillMergePlan> => planMergeFor(runId, 'show'))

  // Merge a run into the vault: copy its notes into a namespaced subfolder so the
  // canonical index picks them up. Reversible — a manifest records what we wrote.
  // `sameAs` names the staged notes the user confirmed are the same thing as
  // their vault twin; each gets a `same_as::` line the map then collapses.
  ipcMain.handle('distill:merge', async (_e, runId: string, opts?: { sameAs?: string[] }): Promise<DistillMergeResult> => {
    const root = vaultRoot
    const owner = index
    if (!root || !owner) throw new Error('Open a vault first.')
    return queueDistillWrite(root, async () => {
      if (index !== owner) throw new Error('The vault changed.')
      const plan = await planMergeFor(runId, 'merge')
      if (index !== owner) throw new Error('The vault changed.')
      // A tick is "same as the twin I was shown": pair each ticked name with the
      // twin the dialog showed beside it, and let the merge keep only those that
      // still hold against the fresh plan (`confirmedSameAs`).
      // A tick with no remembered twin (the vault was closed and reopened in
      // between, which clears what was shown) is dropped, never reinterpreted.
      const twins = shownTwins.get(runId) ?? new Map<string, string>()
      shownTwins.delete(runId)
      const confirmations: { name: string; twin: string }[] = []
      for (const name of opts?.sameAs ?? []) {
        const twin = twins.get(name)
        if (twin) confirmations.push({ name, twin })
      }
      const { manifest, written } = mergeRun(root, runId, plan.entries, {
        sameAs: confirmations
      })
      for (const p of written) {
        try {
          owner.indexFile(p, readFileSync(p, 'utf8'), 0)
        } catch {
          /* unreadable — the watcher will retry */
        }
      }
      notifyVaultChanged()
      notifyIndexChanged()
      notifyTalkDirty()
      return {
        folder: manifest.folder,
        count: manifest.files.filter((file) => !file.asset).length,
        skipped: manifest.skipped?.length ?? 0
      }
    })
  })

  // Undo a merge: take back exactly what it wrote and de-index it. Notes the
  // user edited since merging go to the Trash instead of being deleted.
  ipcMain.handle('distill:unmerge', async (_e, runId: string): Promise<DistillUnmergeResult> => {
    const root = vaultRoot
    const owner = index
    if (!root || !owner) return { removed: 0, trashed: 0 }
    return queueDistillWrite(root, async () => {
      if (index !== owner) throw new Error('The vault changed.')
      const { removed, trashed } = await unmergeRun(root, runId, (p) => shell.trashItem(p))
      const removedNotes = removed.filter((path) => /\.md$/i.test(path))
      const trashedNotes = trashed.filter((path) => /\.md$/i.test(path))
      if (index === owner) {
        for (const p of [...removedNotes, ...trashedNotes]) owner.removeFile(p)
        notifyVaultChanged()
        notifyIndexChanged()
      }
      return { removed: removedNotes.length, trashed: trashedNotes.length }
    })
  })

  // Open the file a distilled document was converted from, in the system's own
  // reader. The renderer names the HASH, never a path: main looks the path up in
  // the source store and refuses anything that is not there any more — so a
  // note cannot talk the app into opening an arbitrary file.
  ipcMain.handle('distill:openOriginal', async (_e, hash: string): Promise<string | null> => {
    if (!vaultRoot) return 'Open a vault first.'
    const path = originalPathOf(vaultRoot, hash)
    if (!path) return "That document's original file isn't where it was — it may have moved."
    const err = await shell.openPath(path)
    return err || null
  })

  ipcMain.handle('distill:mergeStatus', (_e, runId: string): DistillMergeStatus => {
    const root = vaultRoot
    if (!root) return { merged: false }
    const m = readMergeManifest(root, runId)
    // A half-written merge (crash between manifest and copy) is not "merged".
    return m?.complete
      ? {
          merged: true, folder: m.folder, count: m.files.filter((file) => !file.asset).length,
          document: m.files.filter(({ path, asset }) => !asset && dirname(path) === SOURCES_FOLDER)
            .map(({ path }) => join(root, path)).find((path) => existsSync(path))
        }
      : { merged: false }
  })

  ipcMain.handle(
    'figure:analysisStatus',
    (_e, path: string, id: string, runId?: string, context?: FigureContext): FigureAnalysisStatus => {
      const root = vaultRoot
      if (!root) return { analysis: null, available: false, reason: 'Figure unavailable.' }
      const image = resolveNoteFigureBytes(root, path, id, runId, context)
      return figureAnalyses.status(root, image?.ref, chatProviderConfig())
    }
  )

  ipcMain.handle(
    'figure:analyze',
    async (_e, path: string, id: string, runId?: string, context?: FigureContext): Promise<FigureAnalysis> => {
      const root = vaultRoot
      const image = root && resolveNoteFigureBytes(root, path, id, runId, context)
      if (!root || !image) throw new Error('Figure unavailable.')
      return figureAnalyses.analyze(root, image.ref, image, chatProviderConfig())
    }
  )

  // --- Telemetry (measure everything) -------------------------------------
  // Reconcile the measurement to the settings flag (called by the renderer on
  // load and after a settings change; no TOML write).
  ipcMain.handle('telemetry:apply', (_e, enabled: boolean) => {
    if (enabled) telemetry.start()
    else telemetry.stop()
  })
  ipcMain.handle('telemetry:snapshot', () => (telemetry.running ? telemetry.snapshot() : null))

  ipcMain.handle('settings:path', () => ensureSettingsFile())
  ipcMain.handle('settings:read', () => readSettings())
  // The TOML syntax error in `raw` (or null) — lets the settings editor tell
  // the user their edit broke the file instead of silently reverting values.
  ipcMain.handle('settings:validate', (_e, raw: string) => settingsSyntaxError(raw))

  // Quick theme switch from the status bar — edits settings.toml in place
  // (preserving comments) and returns the freshly-parsed Settings.
  ipcMain.handle('settings:setThemeMode', (_e, mode: ThemeMode) => {
    const path = ensureSettingsFile()
    atomicWrite(path, setThemeMode(readText(path), mode))
    return readSettings()
  })

  // Restore the settings file to the shipped factory defaults; returns the new
  // TOML text so the open settings editor can refresh in place.
  ipcMain.handle('settings:reset', () => {
    atomicWrite(settingsFilePath(), DEFAULT_TOML)
    return DEFAULT_TOML
  })
  // Read-only: the documented defaults for "Reveal defaults" (no file write).
  ipcMain.handle('settings:defaults', () => DEFAULT_TOML)

  // Open external links in the system browser. Restricted to http(s) so a
  // crafted note can't launch file:// or other schemes.
  ipcMain.handle('shell:openExternal', (_e, url: string) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
  })

  // Export the current page (with print CSS isolating the note) to a PDF file.
  ipcMain.handle('pdf:export', async (e, suggestedName: string): Promise<boolean> => {
    const data = await e.sender.printToPDF({ printBackground: true })
    const res = await dialog.showSaveDialog(mainWindow ?? undefined!, {
      title: 'Export PDF',
      defaultPath: `${suggestedName || 'note'}.pdf`,
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    })
    if (res.canceled || !res.filePath) return false
    writeFileSync(res.filePath, data)
    return true
  })
}

// Which menu actions currently apply. The renderer reports this (it owns the UI
// state); main greys out the rest. Conservative until the renderer first reports.
let menuState: MenuState = {
  hasVault: false,
  hasNote: false,
  canMark: false,
  canSave: false,
  canAsk: false,
  distilling: false,
  canGoBack: false,
  canGoForward: false,
  hasHeading: false
}

/** Rebuild + install the application menu (after recents or enabled-state change). */
function refreshAppMenu(): void {
  buildAppMenu(() => mainWindow, menuState)
}

// One-shot settings migrations, applied at startup and recorded in a marker
// file — so upgrading an old shipped default happens exactly once per install,
// and a user who later deliberately picks that legacy value keeps it.
function applySettingsMigrations(): void {
  const marker = join(app.getPath('userData'), '.migrations')
  const applied = existsSync(marker) ? readFileSync(marker, 'utf8').split('\n').filter(Boolean) : []
  const id = 'embed-model-multilingual-e5'
  if (applied.includes(id)) return
  const path = ensureSettingsFile()
  let migrated: string | null
  try {
    migrated = migrateEmbedModel(readText(path))
  } catch (err) {
    // Nodebook has to open all the same, and tries again next time.
    return console.error('[settings] Could not update the file', err)
  }
  if (migrated !== null) atomicWrite(path, migrated)
  atomicWrite(marker, [...applied, id].join('\n') + '\n')
}

protocol.registerSchemesAsPrivileged([{ scheme: 'nodebook-figure', privileges: { standard: true, secure: true } }])
app.whenReady().then(() => {
  protocol.handle('nodebook-figure', (request) => handleFigureRequest(request, vaultRoot))
  applySettingsMigrations()
  registerIpc()
  refreshAppMenu()
  createWindow()
  if (readSettings().telemetry.enabled) telemetry.start()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// Quit when the window is closed, on every platform. (We override the macOS
// "stay alive in the dock" convention — Nodebook is a single-window app.)
app.on('before-quit', (event) => {
  if (mainWindow && deferClose(mainWindow, true)) event.preventDefault()
})

app.on('window-all-closed', () => {
  app.quit()
})

app.on('will-quit', () => {
  telemetry.stop()
  void closeVault()
})
