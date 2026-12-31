import { FOCUS_LENSES } from '@shared/distillFocus'
import type { FigureSearchHit } from '@shared/figureSearch'
import { readNoteList } from '@shared/noteList'
import { readNoteMap, updateMapBlock, writeNoteMap, type MapSource, type NoteMap } from '@shared/noteMap'
import { parseProperty } from '@shared/properties'
import { localDay } from '@shared/day'
import { FigureDialog, OpenFigure, type FigureTarget } from './Figures'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { APP_COMMANDS, type AppCommand } from '@shared/commands'
import {
  DEFAULT_EMBED_MODEL,
  DEFAULT_THEME_OVERVIEW_THRESHOLD,
  type DistillDocument,
  type Citation,
  type DistillEstimate,
  type DistillMergePlan,
  type DistillMergeStatus,
  type DistillRunInfo,
  type DistillRunResult,
  type DistillVaultEvidence,
  type HeadingRenamePlan,
  type HeadingRenameResult,
  type MarkdownFile,
  type MenuState,
  type RenamePlan,
  type RenameResult,
  type RevisitNote,
  type SearchHit,
  type Settings
} from '@shared/types'
import { Editor, type Reveal, type ViewMode } from './editor/Editor'
import type { Outline } from './editor/headings'
import { fixedHeading } from '@shared/markdown/headings'
import { editorText } from '@shared/markdown/noteParser'
import { sourceName, thoughtNote } from '@shared/markdown/thoughtNote'
import { BacklinksPanel } from './BacklinksPanel'
import {
  parseCitations,
  parseDocumentNote,
  editorSpan,
  inSeveralPlaces,
  passageProblem,
  resolveAskPassage,
  resolveCitationSpan,
  type NoteCitation,
  type NoteDocument
} from './citations'
import { ipcMessage } from './ipcMessage'
import { MapView } from './MapView'
import { ConfigEditor } from './editor/ConfigEditor'
import { SettingsForm } from './SettingsForm'
import { settingsSyntaxError } from '@shared/settings'
import { markNote } from '@shared/revisit'
import {
  changeNote, insertInNote, NOTE_END, NOTE_START, readNotePlace, readPickedText, showNotePlace, type NotePlace, type PickedText
} from './editor/notePlace'
import {
  coverNote, findAsk, findStep, forgetAsk, goToEntry, keepPlace, NO_HISTORY, renameInHistory, uncoverNote,
  visitFromAsk, visitNote
} from './noteHistory'
import { QuickOpen } from './QuickOpen'
import type { QuickRow } from './quickRows'
import { askIndex, searchFor as listSearch } from './noteList'
import { keepMap, openKeptMap, type KeptMap } from './noteMap'
import { propertyHits } from './propertySearch'
import { OutlineDialog, type OutlineStart } from './OutlineDialog'
import { getTheme } from './editor/themes'
import { FileTree, type ContextTarget } from './FileTree'
import { ContextMenu, type ContextMenuItem } from './ContextMenu'
import { Prompt, type PromptPreset } from './Prompt'
import { ImportPrompt } from './ImportPrompt'
import { CommandNotice, CommandPreview, CommandProgress } from './CommandControls'
import { ReadingPlanDialog, vaultReadingDisclosure } from './ReadingPlanDialog'
import { ResearchTopic } from './ResearchTopic'
import { VaultEvidenceDialog } from './VaultEvidenceDialog'
import { BookExportDialog } from './BookExportDialog'
import { coveragePercent, readingCoverageText, readingSteps } from './readingCoverage'
import { Confirm } from './Confirm'
import { MergeDialog } from './MergeDialog'
import { StatusSelect } from './StatusSelect'
import { MODE_OPTIONS } from './viewModes'
import { renderForPrint } from './markdownRender'
import { useDirtyDoc } from './useDirtyDoc'
import { describePdfExtraction } from '@shared/pdfExtraction'
import { targetResolver, type NoteAlias } from '@shared/markdown/resolveTarget'
import { wikilinkHeading, wikilinkTarget } from '@shared/markdown/wikilink'
import { useCommandRun } from './useCommandRun'
import { useAsk } from './talk/useAsk'
import { useTalk } from './talk/useTalk'
import { getEmbedder } from './talk/embedder'
import { TalkPanel } from './talk/TalkPanel'
import { AskPanel } from './AskPanel'
import { RevisitDue, RevisitPanel } from './RevisitPanel'
import { journalPage } from './journal'
import { TelemetryWidget } from './telemetry/TelemetryWidget'
import { BookMap, type BookMapHandle } from './graph/BookMap'
import { GraphView } from './graph/GraphView'
import { readMapLayout, saveMapLayout, type MapLayout } from './graph/mapLayoutPreference'
import HELP_DOC from './help.md?raw'
import { EXAMPLE_FOLDER, EXAMPLE_NOTES, FIRST_EXAMPLE } from './exampleNotes'

const isMac = navigator.platform.startsWith('Mac')
type ThemeMode = 'system' | 'dark' | 'light'
const savedWithError = (error: string | null): string | null => error &&
  `Saved, but the file has a TOML error — your previous settings stay in effect until it's fixed. (${error})`
const count = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? '' : 's'}`

const MAP_MODE_OPTIONS = [
  { value: 'reading', label: 'Outline' },
  { value: 'code', label: 'Code' }
]
const THEME_OPTIONS = [
  { value: 'system', label: 'System' },
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' }
]

/** What any rename did to links. */
type LinkResult = Omit<HeadingRenameResult, 'wrong'> & { wrong?: number }

/** One open one-line dialog (`Prompt.tsx`), as the app asks for it. */
interface PromptRequest {
  title: string
  initialValue?: string
  placeholder?: string
  confirmLabel?: string
  presets?: PromptPreset[]
  maxLength?: number
  allowEmpty?: boolean
  /** Why this asks, when it is not what the reader chose. */
  reason?: string
  onConfirm: (value: string) => void
}

/** What a new note has besides its title. */
interface NewNote {
  text?: string
  /** Its properties, which go above the title. */
  header?: string
  /** Open it for writing, with the cursor at the end. */
  write?: boolean
}

const noteTitle = (name: string): string => name.trim().replace(/\.md$/i, '')

function figureCoverageText(kept = 0, skipped = 0, uninspected = 0): string {
  return [
    kept && `Preserved ${kept} figure${kept === 1 ? '' : 's'}.`,
    skipped && `Could not preserve ${skipped} figure candidate${skipped === 1 ? '' : 's'}.`,
    uninspected && `Visuals were not inspected on ${uninspected} PDF page${uninspected === 1 ? '' : 's'}.`
  ].filter(Boolean).join(' ')
}

/** Parse an FTS snippet's `<mark>` markers into safe React nodes (no innerHTML). */
function renderSnippet(snippet: string): React.ReactNode {
  let inMark = false
  return snippet.split(/(<mark>|<\/mark>)/).map((part, i) => {
    if (part === '<mark>') {
      inMark = true
      return null
    }
    if (part === '</mark>') {
      inMark = false
      return null
    }
    if (!part) return null
    return inMark ? <mark key={i}>{part}</mark> : <span key={i}>{part}</span>
  })
}

/** Pick a meaningful return target if navigation began outside the map canvas. */
function visibleMapControl(): HTMLElement | SVGElement | undefined {
  const host = document.querySelector('.reader-map-host:not([hidden])')
  if (!host) return undefined
  for (const selector of ['[aria-pressed="true"]', '[tabindex="0"]', 'button:not(:disabled)']) {
    const candidate = [...host.querySelectorAll<HTMLElement | SVGElement>(selector)]
      .find((element) => element.getClientRects().length > 0)
    if (candidate) return candidate
  }
  return undefined
}

export default function App() {
  const printGeneration = useRef(0)
  const [viewFigure, setViewFigure] = useState<FigureTarget | null>(null)
  const [preparingImport, setPreparingImport] = useState<string | null>(null)
  const [vault, setVault] = useState<string | null>(null)
  const currentVault = useRef<{ dir: string } | null>(null)
  const [researchVault, setResearchVault] = useState<typeof currentVault.current>(null)
  const switchingVault = useRef(false)
  const [files, setFiles] = useState<MarkdownFile[]>([])
  const [active, setActive] = useState<MarkdownFile | null>(null)
  const [doc, setDoc] = useState<string | null>(null)
  // Bumped when the active note's file changes on disk under a clean buffer,
  // to remount the editor on the fresh bytes (the island reads its doc once).
  const [noteEpoch, setNoteEpoch] = useState(0)
  // A pending jump: the note, and the cited span or the heading to show once open.
  const [pendingReveal, setPendingReveal] = useState<
    ({ path: string } & Reveal) | null
  >(null)
  // What the editor last reported about the note it shows.
  const [outline, setOutline] = useState<(Outline & { path: string }) | null>(null)
  // The outline map shown as Code. A map opens as Outline.
  const [codeMap, setCodeMap] = useState<string | null>(null)
  const [noteNames, setNoteNames] = useState<string[]>([])
  const [noteAliases, setNoteAliases] = useState<NoteAlias[]>([])
  const [query, setQuery] = useState('')
  const [figureHits, setFigureHits] = useState<FigureSearchHit[]>([])
  const [results, setResults] = useState<SearchHit[]>([])
  // The result opened last, and the search it belongs to. Going Back does not change it.
  const [openedHit, setOpenedHit] = useState<{ query: string; path: string } | null>(null)
  const [telemetryOn, setTelemetryOn] = useState(false)
  const [graphOpen, setGraphOpen] = useState(false)
  const [mapAnchor, setMapAnchor] = useState<MarkdownFile | null>(null)
  const [startGlobal, setStartGlobal] = useState(false)
  const [graphEpoch, setGraphEpoch] = useState(0)
  const [mapLayout, setMapLayout] = useState(readMapLayout)
  const [themeOverviewThreshold, setThemeOverviewThreshold] = useState(DEFAULT_THEME_OVERVIEW_THRESHOLD)
  const pickMapLayout = (layout: MapLayout): void => {
    setMapLayout(layout)
    saveMapLayout(layout)
  }
  /** The kept map on screen, and the block it was opened from. */
  const [openedMap, setOpenedMap] = useState<{
    note: MarkdownFile; source: MapSource; was: NoteMap; initial: KeptMap; layout: MapLayout
  } | null>(null)
  // A finished distill run, shown as its own map; and live progress while running.
  const [distillRun, setDistillRun] = useState<{
    runId: string
    opening: number
  } | null>(null)
  // Keep the originating map mounted while a reader follows notes in the editor.
  const [readerOrigin, setReaderOrigin] = useState<{
    book: typeof distillRun
    trigger?: HTMLElement | SVGElement
    /** Where Back and Forward stood when the reader left the map. */
    historyIndex: number
  } | null>(null)
  const [graphOpening, setGraphOpening] = useState(0)
  const mapLauncher = useRef<HTMLElement | SVGElement | null>(null)
  const focusOnClose = useRef<(() => HTMLElement | SVGElement | null) | null>(null)
  useLayoutEffect(() => {
    const restore = focusOnClose.current
    if (restore && !graphOpen && !distillRun) {
      focusOnClose.current = null
      restore()?.focus({ preventScroll: true })
    }
  }, [graphOpen, distillRun])
  const closeMap = (): void => {
    const run = distillRun
    const launcher = mapLauncher.current
    focusOnClose.current = () => {
      if (run) {
        const row = document.querySelector<HTMLElement>(`.run-item[data-run-id="${CSS.escape(run.runId)}"] .run-item-open`)
        if (row && row.getClientRects().length) return row
      } else if (launcher?.isConnected && launcher.getClientRects().length) return launcher
      return document.querySelector<HTMLElement>('.graph-open-btn') ?? document.querySelector<HTMLElement>('.vault-map-link')
    }
    if (active) setHistory((h) => uncoverNote(h, active.path))
    setDistillRun(null)
    setGraphOpen(false)
  }
  const [citationOrigin, setCitationOrigin] = useState<{
    note: MarkdownFile; citation: number; scrollTop: number
  } | null>(null)
  const [vaultEvidence, setVaultEvidence] = useState<DistillVaultEvidence | null>(null)
  const restoreCitation = useRef<typeof citationOrigin>(null)
  const returnFocus = useRef<{ trigger?: HTMLElement | SVGElement; ifLost?: boolean } | null>(null)
  const bookOpening = useRef(0)
  const bookMap = useRef<BookMapHandle>(null)
  const [outlineStart, setOutlineStart] = useState<OutlineStart | null>(null)
  const outlineTrigger = useRef<HTMLElement | null>(null)
  const [exportBook, setExportBook] = useState<typeof distillRun>(null)
  const currentDistillRun = useRef(distillRun)
  currentDistillRun.current = distillRun
  const [runMerge, setRunMerge] = useState<{
    run: NonNullable<typeof distillRun>
    status: DistillMergeStatus
    dismissed: boolean
  } | null>(null)
  const mergeRead = useRef(0)
  // The merge dialog's plan: what merging this run would do, fetched before the
  // confirm so the user decides with the collisions in front of them.
  const [mergePlan, setMergePlan] = useState<{
    run: NonNullable<typeof distillRun>
    plan: DistillMergePlan
  } | null>(null)
  // What just happened to the last distill run: how many notes were staged (and
  // why zero, when zero) plus the sampling-coverage honesty note — or that the
  // run was cancelled, or its merge undone.
  const [distillDoneNote, setDistillDoneNote] = useState<{
    message: string
    staged?: { runId: string; owner: NonNullable<typeof currentVault.current>; canMerge: boolean }
  } | null>(null)
  // Staged (unmerged or merged) distill runs, listed in the sidebar so a run
  // is never lost once its map is closed.
  const [stagedRuns, setStagedRuns] = useState<DistillRunInfo[]>([])
  const currentRuns = useRef<DistillRunInfo[]>([])
  const runListRequest = useRef(0)
  const discardingRuns = useRef(new Set<string>())
  const { active: activeDistill, progress: distilling, run: runCommand, pause: pauseCommand } = useCommandRun()
  // What the run ahead will cost, worked out from the document before it starts
  // (shown on the progress toast, so "reading a book" is never a black box).
  const pendingImport = useRef<string | null>(null)
  const pickingImport = useRef(false)
  const [importDocument, setImportDocument] = useState<DistillDocument | null>(null)
  const [readingPlan, setReadingPlan] = useState<{
    docId: string
    focus: string
    encoding?: string
    estimate: DistillEstimate
  } | null>(null)
  const [distillEstimate, setDistillEstimate] = useState<DistillEstimate['full'] | null>(null)
  const talk = useTalk()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsView, setSettingsView] = useState<'form' | 'file'>('form')
  const [helpOpen, setHelpOpen] = useState(false)
  const [askOpen, setAskOpen] = useState(false)
  const [askFocus, setAskFocus] = useState(true)
  const [revisitOpen, setRevisitOpen] = useState(false)
  /** The note on screen was opened from Revisit, which can be shown again. */
  const [fromRevisit, setFromRevisit] = useState(false)
  const [settingsPath, setSettingsPath] = useState<string | null>(null)
  const [settingsDoc, setSettingsDoc] = useState<string | null>(null)
  // Bumped to remount the settings form or editor with a new text from disk
  // (and reset its dirty baseline).
  const [settingsEpoch, setSettingsEpoch] = useState(0)
  // Non-null while "Reveal defaults" is showing the read-only defaults reference.
  const [defaultsDoc, setDefaultsDoc] = useState<string | null>(null)
  const [editorTheme, setEditorTheme] = useState('dark')
  const [themeMode, setThemeMode] = useState<ThemeMode>('system')
  const [autosave, setAutosave] = useState({ delayMs: 0, onSwitch: true })
  const [dirs, setDirs] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; items: ContextMenuItem[] } | null>(null)
  // `seq` is what gives the rendered <Prompt> its key. Without it React reuses
  // the mounted instance when one prompt replaces another, and the new dialog
  // opens holding the previous one's typed text — a half-typed note name became
  // the focus of a distill run. `openPrompt` stamps it, so no caller can forget.
  const promptSeq = useRef(0)
  const [prompt, setPrompt] = useState<(PromptRequest & { seq: number }) | null>(null)
  const openPrompt = useCallback((p: PromptRequest): void => {
    setPrompt({ ...p, seq: ++promptSeq.current })
  }, [])
  const [confirm, setConfirm] = useState<{
    message: string
    confirmLabel?: string
    safe?: boolean
    discardRunId?: string
    onConfirm: () => void
  } | null>(null)
  const [savePrompt, setSavePrompt] = useState<{
    seq: number
    message: string
    saveLabel: string
    discardLabel?: string
    resolve: (decision: 'save' | 'discard' | 'cancel') => void
  } | null>(null)
  const [quickOpen, setQuickOpen] = useState(false)
  /** The text selected before the ⌘K box took the focus, which can end the selection. */
  const pickedBefore = useRef<PickedText | null>(null)
  // The notes shown in this window, for Back, Forward and the ⌘K box.
  const [history, setHistory] = useState(NO_HISTORY)
  const ask = useAsk(talk.ask, vault, useCallback(() => setHistory(forgetAsk), []))
  // The place to show once the note being opened is on screen, and what to do there then.
  const placeToShow = useRef<{ path: string; place: NotePlace; focus: boolean; then?: () => void } | null>(null)
  const navigation = useRef(false)
  const navigationVersion = useRef(0)
  const [navigating, setNavigating] = useState(false)
  // The markdown view mode (Code / Live / Reading), persisted across file switches.
  const [noteMode, setNoteMode] = useState<ViewMode>('live')
  const settingsRef = useRef<Settings | null>(null)
  // Off-screen container that holds the fully-rendered note for Print / Export-PDF.
  const printRef = useRef<HTMLDivElement | null>(null)
  // The sidebar search box, so File ▸ Search Text… (⇧⌘F) can focus it.
  const searchList = useRef<HTMLUListElement>(null)
  const searchRef = useRef<HTMLInputElement | null>(null)
  // Non-blocking syntax feedback for the settings editor (set on save).
  const [settingsError, setSettingsError] = useState<string | null>(null)
  // Where to scroll the Help doc on open (Help ▸ Keyboard Shortcuts).
  const [helpReveal, setHelpReveal] = useState<{ from: number; to: number } | null>(null)

  // Apply a theme to the whole app (CSS vars) and surface its name so the
  // editors reconfigure their own compartment to match.
  const applyTheme = (name: string, fontSize: number): void => {
    const root = document.documentElement
    const th = getTheme(name)
    for (const [k, v] of Object.entries(th.vars)) root.style.setProperty(k, v)
    root.style.setProperty('--editor-font-size', `${fontSize}px`)
    root.style.colorScheme = th.dark ? 'dark' : 'light'
    setEditorTheme(name)
  }

  const resolveThemeName = (s: Settings): string => {
    if (!s.theme.followSystem) return s.theme.name
    const osDark = window.matchMedia('(prefers-color-scheme: dark)').matches
    return osDark ? s.theme.dark : s.theme.light
  }

  const applySettings = (s: Settings): void => {
    const prev = settingsRef.current
    settingsRef.current = s
    setThemeOverviewThreshold(s.distill.themeOverviewThreshold)
    if (prev?.talk.chat.provider !== s.talk.chat.provider) {
      // Without a provider, Ask and its Stop button are out of reach.
      if (prev) ask.stop()
      void talk.refreshCanAsk()
    }
    applyTheme(resolveThemeName(s), s.editor.fontSize)
    if (prev && prev.editor.defaultMode !== s.editor.defaultMode) setNoteMode(s.editor.defaultMode)
    setAutosave({ delayMs: s.editor.autosaveDelayMs, onSwitch: s.editor.autosaveOnSwitch })
    setTelemetryOn(s.telemetry.enabled)
    // The quick selector collapses the theme config to system / dark / light.
    setThemeMode(s.theme.followSystem ? 'system' : getTheme(s.theme.name).dark ? 'dark' : 'light')
    // A live change of [talk.embed] or of [talk] enabled (settings save or "Reset
    // to defaults"; prev is null on the mount-time load, where the enable path
    // handles it). Deferred while a distill run is embedding — swapping models
    // mid-run would mix two vector spaces inside one clustering.
    const modelChanged = prev !== null && prev.talk.embed.model !== s.talk.embed.model
    const threadsChanged = prev !== null && prev.talk.embed.threads !== s.talk.embed.threads
    const enabledChanged = prev !== null && prev.talk.enabled !== s.talk.enabled
    if (modelChanged || threadsChanged || enabledChanged) {
      pendingEmbedSwap.current = {
        modelChanged: modelChanged || pendingEmbedSwap.current?.modelChanged === true,
        enabledChanged: enabledChanged || pendingEmbedSwap.current?.enabledChanged === true
      }
      if (!activeDistill.current) runPendingEmbedSwap()
    }
  }

  const pickThemeMode = (mode: string): void => {
    window.nodebook.setThemeMode(mode as ThemeMode).then(applySettings, (err) => setError(ipcMessage(err)))
  }

  // Own telemetry measurement at the app level so it tracks the setting, not the
  // status-bar widget's mount state (which comes and goes with the view).
  useEffect(() => {
    void window.nodebook.telemetryApply(telemetryOn)
  }, [telemetryOn])

  useEffect(() => {
    void window.nodebook.readSettings().then((s) => {
      applySettings(s)
      setNoteMode(s.editor.defaultMode) // notes open in the configured mode
    })
    // Live-follow OS appearance changes when followSystem is on.
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = (): void => {
      const s = settingsRef.current
      if (s && s.theme.followSystem) applyTheme(resolveThemeName(s), s.editor.fontSize)
    }
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
    // Mount-once: load settings + attach the OS-appearance listener.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // A [talk] or [talk.embed] settings change waiting to be applied. A ref (nothing
  // renders it), checked against activeDistill so a change saved mid-distill
  // is deferred to the run's end — swapping the embedder inside one run would
  // cluster vectors from two different models. `modelChanged` is sticky across
  // coalesced changes: any model change in the batch means a full re-index.
  const pendingEmbedSwap = useRef<{ modelChanged: boolean; enabledChanged: boolean } | null>(null)
  const runPendingEmbedSwap = (): void => {
    const swap = pendingEmbedSwap.current
    if (!swap) return
    pendingEmbedSwap.current = null
    if (swap.enabledChanged && !settingsRef.current?.talk.enabled) void talk.disable()
    else void talk.onEmbedConfigChanged(swap.modelChanged)
  }
  const distillBusy = distilling !== null
  useEffect(() => {
    if (!activeDistill.current) runPendingEmbedSwap()
    // runPendingEmbedSwap is stable enough (talk callbacks are memoized); this
    // must fire exactly on distill-run boundaries.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [distillBusy])

  // Answer distill's embed requests with the renderer's WASM embedder (the same
  // one "talk" uses). Main bridges here because the embedder lives in the
  // renderer; this keeps a distilled run's chunks off the canonical store.
  useEffect(() => {
    return window.nodebook.onDistillEmbedRequest(async (texts, requestedModel) => {
      const model = requestedModel ?? settingsRef.current?.talk.embed.model ?? DEFAULT_EMBED_MODEL
      const emb = await getEmbedder(model, { threads: settingsRef.current?.talk.embed.threads })
      const vecs = await emb.embed(texts)
      return { vectors: vecs.map((v) => Array.from(v)), model: emb.model, engineVersion: emb.engineVersion }
    })
  }, [])

  // A question asked during a navigation, while the editor is paused, or by
  // autosave at any time. Only one shows, so a new one cancels the one before.
  const cancelQuestion = useRef<(() => void) | null>(null)
  const askToSave = useCallback(
    (message: string, saveLabel: string, discardLabel?: string) =>
      new Promise<'save' | 'discard' | 'cancel'>((resolve) => {
        cancelQuestion.current?.()
        cancelQuestion.current = () => resolve('cancel')
        setSavePrompt({
          seq: ++promptSeq.current,
          message,
          saveLabel,
          discardLabel,
          resolve: (decision) => {
            cancelQuestion.current = null
            setSavePrompt(null)
            resolve(decision)
          }
        })
      }),
    []
  )

  const saveDocument = useCallback(
    async (path: string, name: string, content: string, expected: string | null) => {
      try {
        for (;;) {
          const result = await window.nodebook.saveFile(path, content, expected)
          if (result.status === 'saved') return true
          const decision = await askToSave(
            result.content === null
              ? `“${name}” was removed from disk while you were editing. Restore it with your version?`
              : `“${name}” changed on disk while you were editing. Overwrite it with your version?`,
            result.content === null ? 'Restore' : 'Overwrite'
          )
          if (decision !== 'save') return false
          // Only overwrite the version for which the user just gave approval.
          expected = result.content
        }
      } catch (err) {
        setError(`Couldn't save “${name}”: ${err instanceof Error ? err.message : String(err)}`)
        return false
      }
    },
    [askToSave]
  )

  const noteSaver = useDirtyDoc({
    docKey: active ? `${active.path}#${noteEpoch}` : null,
    initialDoc: doc,
    persist: (content, expected) =>
      active ? saveDocument(active.path, active.name, content, expected) : Promise.resolve(false),
    autosaveDelayMs: autosave.delayMs
  })

  const configSaver = useDirtyDoc({
    docKey: settingsPath == null ? null : `${settingsPath}#${settingsEpoch}`,
    initialDoc: settingsDoc,
    persist: async (content, expected) => {
      if (!settingsPath || !(await saveDocument(settingsPath, 'Settings', content, expected))) {
        return false
      }
      try {
        setSettingsError(savedWithError(await window.nodebook.validateSettings(content)))
        applySettings(await window.nodebook.readSettings())
      } catch (err) {
        setError(`Settings were saved but could not be applied: ${String(err)}`)
      }
      return true
    },
    autosaveDelayMs: autosave.delayMs
  })
  const { hasChanges: configHasChanges } = configSaver

  /** Put this text in Settings. The form needs a text that can be read. */
  const showSettingsText = useCallback((text: string): void => {
    const error = settingsSyntaxError(text)
    setSettingsDoc(text)
    setSettingsEpoch((e) => e + 1)
    setSettingsError(savedWithError(error))
    if (error) setSettingsView('file')
  }, [])

  // The sidebar's switch for search by meaning writes the settings file itself.
  const talkOn = talk.status?.enabled
  useEffect(() => {
    const known = settingsRef.current
    if (talkOn === undefined || !known || known.talk.enabled === talkOn) return
    known.talk.enabled = talkOn
    if (!settingsPath || !settingsOpen) return
    void window.nodebook.readFile(settingsPath).then((text) => {
      if (!configSaver.hasChanges() && text !== configSaver.getContent()) showSettingsText(text)
    })
    // Only a change of the switch matters here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [talkOn])

  const noteVisible =
    active !== null && doc !== null && !settingsOpen && !helpOpen && !askOpen && !revisitOpen && !distillRun && !graphOpen
  const shownPath = noteVisible ? active.path : null
  const canSave = noteVisible || (settingsOpen && settingsDoc !== null)

  const saveCurrent = useCallback(() => {
    if (navigation.current || !canSave) return
    void (settingsOpen ? configSaver : noteSaver).saveNow()
  }, [canSave, settingsOpen, configSaver, noteSaver])

  // Keep the current editor mounted and pause edits until the save decision
  // and the navigation complete. Cancel or a write failure leaves it intact.
  const navigate = useCallback(
    async <T,>(action: () => T | Promise<T>, reason?: 'close' | 'discard-note' | 'rename'): Promise<T | null> => {
      if (navigation.current) return null
      navigation.current = true
      navigationVersion.current += 1
      setNavigating(true)
      let approved = false
      try {
        const useConfig = settingsOpen && reason !== 'discard-note' && reason !== 'rename'
        const saver = useConfig ? configSaver : noteSaver
        const pending = saver.pauseAutosave()
        let discard = false
        if (pending) {
          if (!(await pending)) return null
        } else if (saver.hasChanges()) {
          let decision: 'save' | 'discard' | 'cancel' = 'save'
          if (reason === 'discard-note') decision = 'discard'
          else if (!autosave.onSwitch) {
            decision = await askToSave(
              `Save your changes to “${useConfig ? 'Settings' : active?.name}”?`,
              'Save',
              'Discard'
            )
          }
          if (decision === 'cancel' || (decision === 'save' && !(await saver.saveNow()))) return null
          discard = decision === 'discard'
        }
        if (shownPath) {
          const place = readNotePlace()
          setHistory((h) => keepPlace(h, shownPath, place))
        }
        const result = await action()
        if (result !== null && discard) saver.discard()
        approved = result !== null
        return result
      } finally {
        // The native close acknowledgement is still in flight after we return.
        if (reason !== 'close' || !approved) {
          navigation.current = false
          setNavigating(false)
        }
      }
    },
    [settingsOpen, configSaver, noteSaver, autosave.onSwitch, askToSave, active, shownPath]
  )

  // Native close and quit both wait for the renderer's normal save decision.
  // Keep the subscription mounted while renders update the decision callback.
  const navigateRef = useRef(navigate)
  navigateRef.current = navigate
  useEffect(() => window.nodebook.onCloseRequested(async () => {
    return (await navigateRef.current(() => true, 'close')) === true
  }), [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (canSave && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        saveCurrent()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [canSave, saveCurrent])

  // Window title reflects unsaved state.
  const currentDirty = settingsOpen ? configSaver.dirty : noteSaver.dirty
  useEffect(() => {
    document.title = `${currentDirty ? '● ' : ''}Nodebook`
  }, [currentDirty])

  const replaceRuns = useCallback((runs: DistillRunInfo[]) => {
    currentRuns.current = runs
    setStagedRuns(runs)
  }, [])

  const refreshRuns = useCallback(async (owner = currentVault.current) => {
    if (!owner || currentVault.current !== owner || switchingVault.current) return
    const request = ++runListRequest.current
    const isCurrent = (): boolean =>
      currentVault.current === owner && !switchingVault.current && runListRequest.current === request
    try {
      const runs = await window.nodebook.distillListRuns()
      if (isCurrent()) replaceRuns(runs)
    } catch (err) {
      if (isCurrent()) setError(`Couldn't list distilled notes: ${String(err)}`)
    }
  }, [replaceRuns])

  const enterVault = useCallback(
    (dir: string) => navigate(async () => {
      const switching = dir !== currentVault.current?.dir
      switchingVault.current = switching
      try {
        const listing = await window.nodebook.openVault(dir)
        if (switching) {
          currentVault.current = { dir }
          setResearchVault(null)
          setHistory(NO_HISTORY)
          replaceRuns([])
          discardingRuns.current = new Set()
          setDistillDoneNote(null)
        }
        switchingVault.current = false
        setOutlineStart(null)
        setReaderOrigin(null)
        setOpenedMap(null)
        setCitationOrigin(null)
        setFromRevisit(false)
        if (pendingImport.current) void window.nodebook.distillDiscardPick(pendingImport.current).catch(() => {})
        pendingImport.current = null
        setImportDocument(null)
        setReadingPlan(null)
        setViewFigure(null)
        setVaultEvidence(null)
        setPreparingImport(null)
        setConfirm((request) => switching && request?.discardRunId ? null : request)
        setVault(dir)
        setActive(null)
        setDoc(null)
        setSettingsOpen(false)
        setHelpOpen(false)
        setAskOpen(false)
        setRevisitOpen(false)
        setGraphOpen(false)
        setQuery('')
        setFiles(listing.files)
        setDirs(listing.dirs)
        setDistillRun(null)
        await Promise.all([
          window.nodebook.noteNames().then(setNoteNames),
          refreshRuns()
        ])
        talk.onVaultOpened() // resume embedding for the newly-opened vault
        return true
      } catch (err) {
        switchingVault.current = false
        if (switching) {
          // The vault before it is open again, perhaps with a new index.
          void refreshRuns()
          talk.onVaultOpened()
        }
        setError(`Couldn't open vault: ${String(err)}`)
        return null
      }
    }),
    [navigate, refreshRuns, replaceRuns, talk]
  )

  const openVault = useCallback(async () => {
    const dir = await window.nodebook.pickVault()
    if (dir) void enterVault(dir)
  }, [enterVault])

  const newVault = useCallback(async () => {
    const dir = await window.nodebook.createVault()
    if (dir) void enterVault(dir)
  }, [enterVault])

  // Re-list files + dirs (after a create/rename/delete, or an external change).
  const relist = useCallback(async (): Promise<MarkdownFile[]> => {
    if (!vault) return []
    const l = await window.nodebook.listVault(vault)
    setFiles(l.files)
    setDirs(l.dirs)
    setNoteNames(await window.nodebook.noteNames())
    return l.files
  }, [vault])

  // Live-refresh the tree when files/dirs change on disk, and keep the knowledge
  // map current when the index content changes (a save added/removed a link).
  useEffect(() => {
    if (!vault) return
    const offVault = window.nodebook.onVaultChanged(() => {
      void relist()
      setGraphEpoch((e) => e + 1)
    })
    const offIndex = window.nodebook.onIndexChanged(() => setGraphEpoch((e) => e + 1))
    return () => {
      offVault()
      offIndex()
    }
  }, [vault, relist])

  // Aliases live in note text, so a save can change them without changing the
  // file list. Refresh on either.
  useEffect(() => {
    let ignore = false
    void window.nodebook.noteAliases()
      .then((aliases) => { if (!ignore) setNoteAliases(aliases) })
      .catch(() => { /* Links by file name still work. */ })
    return () => { ignore = true }
  }, [files, graphEpoch])

  // Reload a *clean* open buffer when its file changes on disk (an external
  // edit, or a relation typed from the map). Content is compared first, so our
  // own save echoing back through the watcher is a no-op. A dirty buffer is
  // left alone — that conflict is handled at save time (see noteSaver).
  const { hasChanges: noteHasChanges, getContent: getNoteContent } = noteSaver
  useEffect(() => {
    let ignore = false
    const unsubscribe = window.nodebook.onFileChanged((path) => {
      if (!active || path !== active.path || navigation.current || noteHasChanges()) return
      void window.nodebook
        .readFile(path)
        .then((content) => {
          if (ignore || navigation.current || noteHasChanges() || content === getNoteContent()) return
          setDoc(content)
          // The words of a jump may now be elsewhere, so only the place is kept.
          setPendingReveal(null)
          placeToShow.current ??= { path, place: { ...NOTE_START, ...readNotePlace(), doc: undefined }, focus: false }
          setNoteEpoch((e) => e + 1) // remount the editor on the fresh bytes
        })
        .catch(() => {
          // vanished mid-read — the vault:changed relist will reconcile
        })
    })
    return () => {
      ignore = true
      unsubscribe()
    }
  }, [active, noteHasChanges, getNoteContent])

  const readAndOpen = useCallback(
    async (f: MarkdownFile, verifiedContent?: string) => {
      try {
        const content = verifiedContent ?? await window.nodebook.readFile(f.path)
        setActive(f)
        setDoc(content)
        setPendingReveal(null)
        setCodeMap(null)
        setCitationOrigin(null)
        setFromRevisit(false)
        setNoteEpoch((e) => e + 1)
        setSettingsOpen(false)
        setHelpOpen(false)
        setAskOpen(false)
        setRevisitOpen(false)
        setDistillDoneNote(notice => notice?.staged ? null : notice)
        setError(null)
        return content
      } catch {
        // The file was moved/deleted out from under us — surface it calmly and
        // refresh the tree rather than letting a raw rejection bubble up.
        setError(`Couldn't open "${f.name}" — it may have been moved or deleted.`)
        void relist()
        return null
      }
    },
    [relist]
  )

  /** Put Ask on screen. Runs inside `navigate`. */
  const showAsk = useCallback((focus: boolean) => {
    setGraphOpen(false)
    setSettingsOpen(false)
    setHelpOpen(false)
    setRevisitOpen(false)
    setAskOpen(true)
    setAskFocus(focus)
  }, [])

  /** Put a note on screen. Runs inside `navigate`. */
  const showFile = useCallback(
    async (f: MarkdownFile, destination: 'editor' | 'graph' | 'new-map' = 'editor',
      trigger?: HTMLElement | SVGElement) => {
      const content = await readAndOpen(f)
      if (content === null) return null
      if (destination === 'editor') {
        if (distillRun || graphOpen) {
          setReaderOrigin({ book: distillRun, trigger: trigger ?? visibleMapControl(), historyIndex: history.index })
        }
        setGraphOpen(false)
      } else {
        setReaderOrigin(null)
        setMapAnchor(f)
        setStartGlobal(false)
        if (destination === 'new-map') {
          mapLauncher.current = trigger ?? null
          setOpenedMap(null)
          setGraphOpening((n) => n + 1)
        }
        setGraphOpen(true)
      }
      setDistillRun(null)
      return content
    },
    [readAndOpen, graphOpen, distillRun, history.index]
  )
  const openFile = useCallback(
    (...file: Parameters<typeof showFile>) => navigate(() => showFile(...file)), [navigate, showFile])

  const saveResearch = async (id: string): Promise<boolean> => {
    const owner = researchVault
    if (!owner || currentVault.current !== owner || switchingVault.current) return false
    let saved = false
    // Without a new note on screen, null keeps the reader's draft in the editor.
    await navigate(async () => {
      if (currentVault.current !== owner || switchingVault.current) return null
      const path = await window.nodebook.researchSave(id)
      saved = true
      try {
        const overview = (await relist()).find((file) => file.path === path)
        if (overview && await readAndOpen(overview) !== null) {
          setReaderOrigin(null)
          setGraphOpen(false)
          setDistillRun(null)
          setDistillDoneNote((notice) => notice?.staged ? null : notice)
          return true
        }
        setError('Research notes were saved, but the overview could not be opened.')
      } catch (reason) {
        setError(`Research notes were saved, but the overview could not be opened. ${String(reason)}`)
      }
      return null
    })
    return saved
  }

  const { ready: talkReady, searchSemantic } = talk
  // A saved note can gain or lose the value searched for.
  const propertyEpoch = parseProperty(query.trim()) ? graphEpoch : 0
  useEffect(() => {
    const q = query.trim()
    if (!q) {
      setResults([])
      setFigureHits([])
      setOpenedHit(null)
      return
    }
    let ignore = false
    const condition = parseProperty(q)
    const t = setTimeout(async () => {
      if (condition) {
        // The box belongs to no note, so a link is read from the top of the vault.
        const rows = await window.nodebook.queryNotes({ conditions: [condition], columns: [], from: `${vault}/` })
        if (!ignore) setResults(propertyHits(condition, rows))
        return
      }
      // When semantic search is live, fuse keyword + meaning; else keyword only.
      const [hits, figures] = await Promise.all([
        talkReady ? searchSemantic(q) : window.nodebook.search(q),
        window.nodebook.searchFigures(q).catch(() => [])
      ])
      if (!ignore) {
        setResults(hits)
        setFigureHits(figures)
      }
    }, 150)
    return () => {
      ignore = true
      clearTimeout(t)
    }
  }, [query, talkReady, searchSemantic, vault, propertyEpoch])

  const noteByPath = useMemo(() => new Map(files.map((f) => [f.path, f])), [files])
  const openPathInEditor = useCallback((path: string, trigger?: HTMLElement | SVGElement): void => {
    const file = noteByPath.get(path)
    if (file) void openFile(file, 'editor', trigger)
    else setError(`Couldn't open the selected note — it may have been moved or deleted.`)
  }, [noteByPath, openFile])
  const backToMap = (focus: boolean): void => {
    if (!readerOrigin) return
    void navigate(() => {
      setCitationOrigin(null)
      if (focus) returnFocus.current = { trigger: readerOrigin.trigger }
      setDistillRun(readerOrigin.book)
      setGraphOpen(readerOrigin.book === null)
      setReaderOrigin(null)
      setHistory((h) => coverNote(h, readerOrigin.historyIndex))
      return true
    })
  }

  // Every way of opening a note, and of leaving a map, ends with a note on screen.
  // One that was only covered, by a map or Settings, shows the place it was left at.
  const covered = useRef<number | null>(null)
  useEffect(() => {
    if (!shownPath) {
      covered.current = noteEpoch
      return
    }
    const entry = history.entries[history.index]
    if (covered.current === noteEpoch && entry?.path === shownPath && entry.place) {
      // Whatever covered it decides where the focus goes.
      placeToShow.current ??= { path: shownPath, place: entry.place, focus: false }
    }
    covered.current = null
    setHistory((h) => visitNote(h, shownPath))
    // Only a change of what is on screen counts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shownPath])
  const backShowsMap = readerOrigin !== null && !askOpen && !revisitOpen && !helpOpen && !settingsOpen && !graphOpen && !distillRun
  const backStep = findStep(history, -1, shownPath, (path) => noteByPath.has(path))
  const forwardStep = findStep(history, 1, shownPath, (path) => noteByPath.has(path))
  // Where Ask itself is open, Back leads on to the note it covers.
  const askStep = askOpen ? null : findAsk(history, shownPath, (path) => noteByPath.has(path))
  const canGoBack = vault !== null && (askStep !== null || backShowsMap || backStep !== null)
  const canGoForward = vault !== null && forwardStep !== null
  const backToAsk = (focus: boolean): void => {
    if (askStep === null) return
    void navigate(() => {
      showAsk(focus)
      setHistory((h) => coverNote(h, askStep))
      return true
    })
  }
  const closeAsk = (): void => {
    if (active) setHistory((h) => uncoverNote(h, active.path))
    setAskOpen(false)
  }
  /** A reader who goes through the results keeps the keyboard there. */
  const inResults = (): boolean => !!searchList.current &&
    [searchRef.current, searchList.current].some((el) => el?.contains(document.activeElement))
  const keepInResults = (e: React.MouseEvent): void => { if (inResults()) e.preventDefault() }
  const goHistory = (step: number | null, focus: boolean): void => {
    const entry = step === null ? undefined : history.entries[step]
    const file = entry && noteByPath.get(entry.path)
    if (step === null || !file) return
    void navigate(async () => {
      if (await readAndOpen(file) === null) return null
      placeToShow.current = { path: entry.path, place: entry.place ?? NOTE_START, focus }
      // An outline map left as Code comes back as Code.
      if (entry.place && !entry.place.map) setCodeMap(entry.path)
      if (step > history.index && (graphOpen || distillRun)) {
        setReaderOrigin({ book: distillRun, trigger: visibleMapControl(), historyIndex: history.index })
      }
      setGraphOpen(false)
      setDistillRun(null)
      setHistory((h) => goToEntry(h, step))
      return true
    })
  }
  // What Back and Forward show gets the keyboard, unless the reader is in the results.
  const goBack = (): void => {
    const focus = !inResults()
    if (askStep !== null) backToAsk(focus)
    else if (backShowsMap) backToMap(focus)
    else goHistory(backStep, focus)
  }
  const goForward = (): void => goHistory(forwardStep, !inResults())
  useEffect(() => {
    if (navigating || !placeToShow.current) return
    // The note's editor mounts just before this effect. Waiting for a frame would let
    // the reader type first, at the wrong place.
    const next = placeToShow.current
    if (next.path === shownPath) {
      placeToShow.current = null
      showNotePlace(next.place, next.focus)
      next.then?.()
      return
    }
    // The note may still be on its way. If another one opened instead, forget the place.
    const frame = requestAnimationFrame(() => { placeToShow.current = null })
    return () => cancelAnimationFrame(frame)
  }, [navigating, noteEpoch, shownPath])
  useLayoutEffect(() => {
    if (!returnFocus.current || navigating) return
    const { trigger, ifLost } = returnFocus.current
    returnFocus.current = null
    if (ifLost && document.activeElement !== document.body) return
    const target = trigger?.isConnected && !trigger.closest('[hidden]') ? trigger :
      visibleMapControl()
    target?.focus({ preventScroll: true })
  }, [navigating, readerOrigin])

  const resolveTarget = useMemo(
    () => targetResolver([...noteByPath.keys()], noteAliases), [noteByPath, noteAliases])
  // A file name wins over an alias, so do not suggest an alias a file has taken.
  const linkAliases = useMemo(() => {
    const byName = targetResolver([...noteByPath.keys()])
    return noteAliases.filter(({ alias }) => !noteByPath.has(byName(alias, '').id))
  }, [noteByPath, noteAliases])
  const resolveFile = useCallback(
    (target: string) => noteByPath.get(resolveTarget(target, active?.path ?? '').id),
    [noteByPath, resolveTarget, active?.path]
  )
  /** The id of the note a link in the open note names, or `ghost:…`. */
  const resolveLink = useCallback(
    (target: string) => resolveTarget(target, active?.path ?? '').id, [resolveTarget, active?.path])
  /** For a page to write on, as Reading view takes no text. */
  const leaveReading = useCallback((): void => setNoteMode((mode) => mode === 'reading' ? 'live' : mode), [])
  /** Make a note and open it. All of it is one navigation, so the note on screen takes no
   *  keys meanwhile. A function gets its content once the edits there are settled, or
   *  says why there is none and returns null. */
  const createNote = useCallback(
    async (dir: string, name: string, note: NewNote | (() => Promise<NewNote | null>) = {}): Promise<boolean> => {
      let made = false
      // If no note opens, the one on screen gets the keyboard back.
      returnFocus.current = { trigger: document.querySelector<HTMLElement>('.note-content .cm-content') ?? undefined, ifLost: true }
      await navigate(async () => {
        try {
          const content = typeof note === 'function' ? await note() : note
          if (!content) return null
          const { text, header, write } = content
          const path = await window.nodebook.createFile(
            dir, name, text && `${header ? `${header}\n\n` : ''}# ${noteTitle(name)}\n\n${text}\n`)
          if (!path) {
            setError(`Couldn't create “${name}”. The name may be taken or not allowed.`)
            return null
          }
          made = true
          const file = (await relist()).find((f) => f.path === path)
          if (!file) return null
          if (write) placeToShow.current = { path, place: NOTE_END, focus: true }
          const shown = await showFile(file)
          if (shown === null) placeToShow.current = null
          else {
            returnFocus.current = null
            if (write) leaveReading()
          }
          return shown
        } catch (err) {
          setError(`Couldn't create “${name}”: ${String(err)}`)
          return null
        }
      })
      return made
    },
    [relist, navigate, showFile, leaveReading]
  )
  // A link to a missing note offers to make it where the link will find it.
  const offerNote = useCallback(
    (target: string): void => {
      if (!vault || !active) return
      const folders = target.replace(/\\/g, '/').replace(/^\.?\//, '').replace(/\.md$/i, '').split('/')
      if (folders.some((part) => !part.trim() || part.startsWith('.'))) {
        setError(`“${target}” can't be used as a note name.`)
        return
      }
      const name = folders.pop()!
      const dir = folders.length ? [vault, ...folders].join('/') : active.path.replace(/[/\\][^/\\]*$/, '')
      setConfirm({
        message: `Create “${target}”?`,
        confirmLabel: 'Create',
        safe: true,
        onConfirm: () => {
          setConfirm(null)
          void createNote(dir, name)
        }
      })
    },
    [vault, active, createNote]
  )
  const isMap = !!active?.rel.endsWith('.map.md')
  const openLink = useCallback(
    (link: string) => {
      const target = wikilinkTarget(link)
      const heading = wikilinkHeading(link)
      const file = !target && heading ? active : resolveFile(target)
      if (file && heading && file.path === active?.path) {
        setError(null)
        setPendingReveal({ path: file.path, heading })
      } else if (file) {
        void openFile(file).then((content) => {
          if (content !== null && heading) setPendingReveal({ path: file.path, heading })
        })
      // Reading is a read-only view, so it only follows links.
      } else if (target && (noteMode !== 'reading' || isMap)) offerNote(target)
    },
    [resolveFile, openFile, offerNote, noteMode, isMap, active]
  )
  const linkExists = useCallback(
    (link: string) => !!(wikilinkTarget(link) ? resolveFile(wikilinkTarget(link)) : wikilinkHeading(link)),
    [resolveFile]
  )

  // Provenance: a distilled note carries `cite:` spans in its frontmatter.
  // Clicking one opens its source note with the cited range highlighted.
  const citations = useMemo<NoteCitation[]>(
    () => (active ? parseCitations(doc ?? '') : []),
    [active, doc]
  )
  // A `kind: document` note IS a converted book, and remembers the file it came
  // from — that is what "Open original" opens. The renderer only ever hands
  // main the HASH; main owns the path (see `distill:openOriginal`).
  const sourceDocument = useMemo<NoteDocument | null>(
    () => (active ? parseDocumentNote(doc ?? '') : null),
    [active, doc]
  )
  const openOriginal = useCallback(() => {
    const hash = sourceDocument?.hash
    if (!hash || !sourceDocument?.path) return
    void window.nodebook.distillOpenOriginal(hash).then((err) => {
      if (err) setError(err)
    })
  }, [sourceDocument])
  // Self-healing: the recorded [start,end) can drift once the source note is
  // edited after a distill run. Re-verify against the source's current
  // content before revealing — relocate via the quote if it moved, or open
  // without a highlight (and say so) if it can't be found at all. A citation
  // from before quotes were captured (c.quote undefined) is trusted as-is.
  const backToCitingNote = (): void => {
    if (!citationOrigin) return
    void navigate(async () => {
      if (await readAndOpen(citationOrigin.note) === null) return null
      restoreCitation.current = citationOrigin
      return true
    })
  }
  useLayoutEffect(() => {
    if (navigating || !restoreCitation.current) return
    const entry = restoreCitation.current
    const frame = requestAnimationFrame(() => {
      restoreCitation.current = null
      const scroller = document.querySelector('.note-content .cm-scroller')
      if (scroller) scroller.scrollTop = entry.scrollTop
      document.querySelectorAll<HTMLElement>('.sources .source-cite')[entry.citation]?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [navigating, active?.path])
  const openCitation = useCallback(
    (c: NoteCitation, citationIndex: number) => {
      if (!active) return
      const scrollTop = document.querySelector('.note-content .cm-scroller')?.scrollTop ?? 0
      const origin = { note: active, citation: citationIndex, scrollTop }
      if (c.vaultSnapshot) {
        const selector = c.vaultSnapshotId ?? resolveFile(c.source)?.path
        const quote = c.quote
        if (!selector || !quote) {
          setError('Couldn’t find the saved vault source for this citation.')
          return
        }
        void navigate(async () => {
          const evidence = await window.nodebook.distillVaultEvidence(selector, c.start, c.end, quote)
          if (!evidence) {
            setError('Couldn’t verify this citation against the saved vault source.')
            return null
          }
          const original = evidence.kind === 'note' && files.find((file) => file.path === evidence.path)
          if (!original) {
            setVaultEvidence(evidence)
            return null
          }
          await readAndOpen(original, evidence.text)
          setCitationOrigin(origin)
          setPendingReveal({ path: original.path, ...editorSpan(evidence.text, evidence.start, evidence.end) })
          return true
        }).catch(() => setError('Couldn’t read the saved vault source.'))
        return
      }
      const f = resolveFile(c.source)
      if (!f) return
      void openFile(f).then((content) => {
        if (content === null) return
        setCitationOrigin(origin)
        const res = resolveCitationSpan(content, c)
        if (res.status === 'not-found' || res.status === 'ambiguous') {
          setPendingReveal(null)
          setError(res.status === 'ambiguous' ? inSeveralPlaces(f.name)
            : `Couldn't locate the cited passage in "${f.name}" — the source may have changed.`)
        } else {
          setPendingReveal({ path: f.path, ...editorSpan(content, res.start, res.end) })
        }
      })
    },
    [resolveFile, openFile, active, files, navigate, readAndOpen]
  )
  /** Mark a passage in the note just opened, or say why no place in it is certain. */
  const markPassage = useCallback((file: MarkdownFile, content: string, quote: string, keepFocus = false): void => {
    const found = resolveAskPassage(content, { quote })
    if (found) setPendingReveal({ path: file.path, ...editorSpan(content, found.start, found.end), keepFocus })
    else setError(passageProblem(content, quote, file.name))
  }, [])
  const openAskPassage = useCallback(
    (c: Citation): void => {
      const f = files.find((x) => x.path === c.path)
      if (!f) {
        setError(`Couldn't open "${c.title}" — it may have been moved or deleted.`)
        return
      }
      void navigate(async () => {
        const content = await showFile(f)
        if (content === null) return null
        setHistory((h) => visitFromAsk(h, f.path))
        markPassage(f, content, c.quote)
        return true
      })
    },
    [files, navigate, showFile, markPassage]
  )
  const openHit = (hit: SearchHit, file: MarkdownFile): void => {
    // The keyboard stays in the results, to go on to the next one.
    void navigate(async () => {
      const content = await showFile(file)
      if (content === null) return null
      setOpenedHit({ query, path: hit.path })
      if (hit.passage) markPassage(file, content, hit.passage, true)
      return true
    })
  }
  const revealRange = useMemo(
    () => active && pendingReveal && pendingReveal.path === active.path ? pendingReveal : null,
    [active, pendingReveal]
  )

  // A jump happens once. Without this, closing Settings would repeat it.
  useEffect(() => { if (!noteVisible) setPendingReveal(null) }, [noteVisible])
  // A place in the text can only be shown in the text.
  useEffect(() => { if (pendingReveal) setCodeMap(pendingReveal.path) }, [pendingReveal])
  const mapOutline = isMap && codeMap !== active?.path
  // For an outline map, Outline takes the place of Reading and Code of the rest.
  const editorMode = !isMap ? noteMode : mapOutline ? 'reading' : 'code'
  const setEditorMode = useCallback((mode: ViewMode): void => {
    if (!isMap) return setNoteMode(mode)
    setPendingReveal(null)
    setCodeMap(mode === 'reading' ? null : active!.path)
  }, [isMap, active])

  const openSettings = useCallback(() => {
    if (settingsOpen) return
    void navigate(async () => {
      try {
        const p = await window.nodebook.settingsPath()
        const content = await window.nodebook.readFile(p)
        setSettingsPath(p)
        setSettingsView('form')
        showSettingsText(content)
        setDefaultsDoc(null) // start with the defaults reference hidden
        setSettingsOpen(true)
        setHelpOpen(false)
        setGraphOpen(false)
        setAskOpen(false)
        setRevisitOpen(false)
        return true
      } catch (err) {
        setError(`Couldn't open settings: ${String(err)}`)
        return null
      }
    })
  }, [navigate, settingsOpen, showSettingsText])

  // Explicitly recenter the vault map on a different note.
  const openPathInGraph = useCallback(
    (path: string) => {
      const f = noteByPath.get(path)
      if (f) void openFile(f, 'graph')
    },
    [noteByPath, openFile]
  )

  const openHelp = useCallback(
    (section?: string) => {
      void navigate(() => {
        setGraphOpen(false)
        setSettingsOpen(false)
        setAskOpen(false)
        setRevisitOpen(false)
        // Help ▸ Keyboard Shortcuts opens the same doc scrolled to its section.
        if (section === 'shortcuts') {
          const at = HELP_DOC.indexOf('## Keyboard shortcuts')
          setHelpReveal(at >= 0 ? { from: at, to: at } : null)
        } else {
          setHelpReveal(null)
        }
        setHelpOpen(true)
      })
    },
    [navigate]
  )

  const openAsk = useCallback(() => { void navigate(() => showAsk(true)) }, [navigate, showAsk])

  const openRevisit = (): void => {
    void navigate(() => {
      setGraphOpen(false)
      setSettingsOpen(false)
      setHelpOpen(false)
      setAskOpen(false)
      setRevisitOpen(true)
    })
  }

  /** Open the note named after today's date, at its end. Make it first if needed. */
  const openToday = async (): Promise<void> => {
    if (!vault) return
    const day = localDay(new Date())
    const shown = noteVisible && settingsRef.current && journalPage({ files, dirs }, settingsRef.current.journal.folder, day)
    if (shown && shown.file?.path === shownPath) {
      flushSync(leaveReading)
      return showNotePlace(NOTE_END, true)
    }
    await navigate(async () => {
      // Read only now: leaving Settings can have saved another folder.
      const { folder } = (await window.nodebook.readSettings()).journal
      const page = journalPage({ files, dirs }, folder, day)
      if (!page) {
        setError(`“${folder}” can't be used as the journal folder. Change the journal folder in Settings.`)
        return null
      }
      let { file } = page
      if (!file) {
        try {
          // Never replaces a file, so one made meanwhile is simply opened.
          await window.nodebook.createFile(`${vault}/${page.dir}`, day)
          file = journalPage({ files: await relist(), dirs }, folder, day)?.file
        } catch (err) {
          setError(`Couldn't create “${day}”: ${ipcMessage(err)}`)
          return null
        }
      }
      if (!file) {
        setError(`Couldn't create “${day}” in “${folder}”.`)
        return null
      }
      placeToShow.current = { path: file.path, place: NOTE_END, focus: true }
      const content = await showFile(file)
      if (content === null) placeToShow.current = null
      else leaveReading()
      return content
    })
  }

  const resetSettingsToDefaults = useCallback(() => {
    setConfirm({
      message: 'Reset all settings to factory defaults? Your customizations will be lost.',
      onConfirm: () => {
        setConfirm(null)
        void window.nodebook.resetSettings().then(async (toml) => {
          showSettingsText(toml)
          applySettings(await window.nodebook.readSettings())
        })
      }
    })
    // applySettings only closes over stable setters + module helpers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Toggle the read-only defaults reference beside the editable config. Purely a
  // view — it never writes the file (that's what "Reset to defaults" is for).
  const revealDefaults = useCallback(() => {
    if (defaultsDoc !== null) setDefaultsDoc(null)
    else void window.nodebook.defaultSettings().then(setDefaultsDoc)
  }, [defaultsDoc])

  const switchSettingsView = (): void => {
    if (settingsView === 'form') return setSettingsView('file')
    const error = settingsSyntaxError(configSaver.getContent() ?? '')
    setSettingsError(error && `Fix this TOML error to go back to the form. (${error})`)
    if (error || !settingsPath) return
    // Leaving the editor saves or asks, as leaving a note does. Otherwise the next
    // choice in the form would save an edit that the form does not show.
    void navigate(async () => {
      const text = await window.nodebook.readFile(settingsPath)
      setDefaultsDoc(null)
      setSettingsView('form')
      showSettingsText(text)
      return true
    })
  }

  // Render the note's *current* (possibly unsaved) text into the off-screen
  // print container. CodeMirror virtualizes off-screen lines, so we can't print
  // the editor directly — markdown-it gives us the whole document at once, once
  // the note's lists have their rows. Print/printToPDF wait for this.
  const fillPrint = useCallback(async () => {
    const container = printRef.current
    if (!container || !active) return false
    const generation = ++printGeneration.current
    const html = await renderForPrint(noteSaver.getContent() ?? doc ?? '', active.path, askIndex)
    if (printGeneration.current !== generation) return false
    container.innerHTML = html
    const figures = Array.from(container.querySelectorAll<HTMLImageElement>('img[src^="nodebook-figure:"]'))
    await Promise.allSettled(figures.map((image) => image.decode()))
    return printRef.current === container && printGeneration.current === generation
  }, [noteSaver, doc, active])

  useLayoutEffect(() => { printGeneration.current++ }, [active?.path])

  const exportPdf = useCallback(async () => {
    if (!await fillPrint()) return
    await window.nodebook.exportPdf(active?.name ?? 'note')
    // Empty the imperatively-filled container once the PDF is written — the
    // rendered HTML must not linger in the DOM (React doesn't know about it).
    if (printRef.current) printRef.current.innerHTML = ''
  }, [fillPrint, active])

  // Same cleanup for ⌘P: the browser fires afterprint when the dialog closes.
  useEffect(() => {
    const clear = (): void => {
      if (printRef.current) printRef.current.innerHTML = ''
    }
    window.addEventListener('afterprint', clear)
    return () => window.removeEventListener('afterprint', clear)
  }, [])

  // Absolute directory a "new" action should create into.
  const dirOf = (target: ContextTarget): string => {
    if (!vault) return ''
    if (target.kind === 'folder') return `${vault}/${target.path}`
    if (target.kind === 'file') return target.file.path.replace(/\/[^/]*$/, '')
    return vault
  }

  // Absolute path + display name of a rename/delete target (file or folder).
  const pathOf = (target: ContextTarget): string =>
    target.kind === 'file' ? target.file.path : `${vault}/${(target as { path: string }).path}`
  const labelOf = (target: ContextTarget): string =>
    target.kind === 'file'
      ? target.file.name
      : (target as { path: string }).path.split('/').pop() ?? ''
  const activeRef = useRef(active)
  activeRef.current = active
  const activeWithin = (target: ContextTarget): MarkdownFile | null => {
    const note = activeRef.current
    if (!note) return null
    if (target.kind === 'file' && target.file.path === note.path) return note
    if (target.kind === 'folder' && note.rel.startsWith(`${target.path}/`)) return note
    return null
  }

  /** Ask for a name and make the note. `body` can depend on where the note is, as the
   *  links in it do. If it has a problem there, ask again before making anything. */
  const newNoteIn = useCallback(
    (dir: string, body?: NewNote | ((path: string) => NewNote | (() => Promise<NewNote | null>) | { problem: string }), opts?: {
      reason?: string; then?: () => void
    }): void => {
      const ask = (reason?: string, initialValue?: string): void => openPrompt({
        title: 'New note name',
        reason,
        initialValue,
        onConfirm: (name) => {
          const made = typeof body === 'function' ? body(`${dir}/${noteTitle(name)}.md`) : body
          if (made && 'problem' in made) return ask(made.problem, name)
          setPrompt(null)
          void createNote(dir, name, made).then((done) => { if (done) opts?.then?.() })
        }
      })
      ask(opts?.reason)
    },
    [createNote, openPrompt]
  )

  /** Fill an empty vault with a few linked notes to try things on, and open the first. */
  const addExamples = (): Promise<unknown> => navigate(async () => {
    // Always a new folder: the first note says that all of it can be deleted.
    let folder = EXAMPLE_FOLDER
    let problem = ''
    try {
      let dir = vault && await window.nodebook.createDir(vault, folder)
      for (let n = 2; vault && !dir && n < 10; n++) dir = await window.nodebook.createDir(vault, folder = `${EXAMPLE_FOLDER} ${n}`)
      if (!dir) throw new Error('the folder could not be made.')
      for (const [name, text] of Object.entries(EXAMPLE_NOTES)) {
        const path = await window.nodebook.createFile(dir, name, text.replace(`\`${EXAMPLE_FOLDER}\``, `\`${folder}\``))
        if (!path) throw new Error(`“${folder}/${name}” could not be made.`)
      }
    } catch (err) {
      problem = ipcMessage(err)
    }
    const first = (await relist()).find(({ rel }) => rel === `${folder}/${FIRST_EXAMPLE}.md`)
    if (first && !problem) return showFile(first)
    setError(`Couldn't add all of the example notes: ${problem}`)
    return null
  })

  const noRoom = (note: string, what: string): string =>
    `The ${what} cannot go into “${note}” at the cursor. It would become part of the text there, for example of a code block without an end. Name a new note for it.`
  const canKeepHere = noteVisible && !isMap && noteMode !== 'reading'
  /** Put the property search into the open note as a list, or into a new note. */
  const keepList = (search: string): void => {
    if (!vault) return
    const block = (text: string): string => `\`\`\`list\n${text}\n\`\`\``
    if (canKeepHere && insertInNote(block(listSearch(search, active.path, vault, resolveTarget)))) return
    newNoteIn(vault, { text: block(search) }, { reason: canKeepHere ? noRoom(active.name, 'list') : undefined })
  }

  /** The open note has a text to put a map in, once the map on screen closes. */
  const canKeepMapHere = active !== null && doc !== null && !isMap && noteMode !== 'reading'
  const lostWords = (lost: number): string =>
    `${count(lost, 'name')} could not be kept, because a link cannot hold ${lost === 1 ? 'it' : 'them'}.`
  const unkept = 'This map cannot be kept, because a link cannot hold the name of its note.'
  const unwritten = 'This map cannot be kept, because a card cannot hold one of the names in it.'
  /** Put the map on screen into the open note as a card, or into a new note. */
  const keepThisMap = (kept: KeptMap): void => {
    if (!vault) return
    const blockFor = (path: string): { text: string; lost: number } | { problem: string } => {
      // The new note counts: it can take a name that a shorter link meant.
      const resolve = noteByPath.has(path) ? resolveTarget : targetResolver([...noteByPath.keys(), path], noteAliases)
      const written = keepMap(kept, { file: path, root: vault, resolve })
      if (!written) return { problem: unkept }
      const text = writeNoteMap(written.map)
      return text === null ? { problem: unwritten } : { text, lost: written.lost }
    }
    const sayLost = (lost: number): void => { if (lost) setError(`The map is in the note, but ${lostWords(lost)}`) }
    const inNewNote = (reason?: string): void => {
      const anywhere = blockFor(`${vault}/.md`)
      if ('problem' in anywhere) return setError(anywhere.problem)
      newNoteIn(vault, (path) => {
        const name = noteTitle(path.split('/').pop()!)
        if (/\.map$/i.test(name)) return { problem: `“${name}” would be an outline, which cannot show the map. Choose another name.` }
        const block = blockFor(path)
        return 'problem' in block || block.lost > anywhere.lost
          ? { problem: `The map cannot go into a note called “${name}”, because the new note would take a name that the map needs. Choose another name.` }
          : block
      }, { reason, then: () => sayLost(anywhere.lost) })
    }
    if (!canKeepMapHere) return inNewNote()
    const block = blockFor(active.path)
    if ('problem' in block) return setError(block.problem)
    void navigate(() => {
      const entry = history.entries[history.index]
      placeToShow.current = {
        path: active.path, place: (entry?.path === active.path && entry.place) || NOTE_END, focus: true,
        then: () => insertInNote(block.text) ? sayLost(block.lost) : inNewNote(noRoom(active.name, 'map'))
      }
      setReaderOrigin({ book: null, trigger: visibleMapControl(), historyIndex: history.index })
      setGraphOpen(false)
      return true
    })
  }

  /** Make a note that quotes `picked`, the text selected in the open note, and open it
   *  to write below the quote. */
  const newNoteFromSelection = (picked: PickedText | null): void => {
    if (!vault || !active) return
    if (!picked) {
      setError('Select the text for the new note first. The properties at the top do not count.')
      return
    }
    const source = active
    const nameFrom = (path: string): string | undefined => sourceName(source.path, path, vault,
      noteByPath.has(path) ? resolveTarget : targetResolver([...noteByPath.keys(), path], noteAliases))
    if (!nameFrom(`${vault}/.md`)) {
      setError(`“${source.name}” cannot be the source of a note, because a link cannot hold its name. Rename it first.`)
      return
    }
    newNoteIn(vault, (path) => {
      const title = noteTitle(path.split('/').pop()!)
      if (/\.map$/i.test(title)) return { problem: `“${title}” would be an outline. Choose another name.` }
      const name = nameFrom(path)
      if (!name) {
        return { problem: `A note called “${title}” would take the name that leads to “${source.name}”. Choose another name.` }
      }
      return async () => {
        // The quote and its place are those of the file. After Discard, or a change by
        // another program, they could be another passage, so then the reader picks again.
        const content = await window.nodebook.readFile(source.path)
        if (editorText(content).text === picked.note) return { ...thoughtNote(content, picked.from, picked.to, name), write: true }
        const place = readNotePlace() ?? NOTE_START
        if (await showFile(source) !== null) {
          placeToShow.current = { path: source.path, place: { ...place, doc: undefined }, focus: true }
        }
        setError(`“${source.name}” has changed since you selected the text. Select it again.`)
        return null
      }
    })
  }

  /** Open a map from its card in the open note. */
  const openKept = (source: MapSource, text: string): void => {
    if (!active) return
    const was = readNoteMap(text)
    const initial = openKeptMap(was, resolveLink)
    const focus = initial.focus === null ? active : noteByPath.get(initial.focus)
    if (!focus) return
    void navigate(() => {
      setReaderOrigin(null)
      mapLauncher.current = null
      setMapAnchor(focus)
      setStartGlobal(initial.focus === null)
      setOpenedMap({ note: active, source, was, initial, layout: initial.layout })
      setGraphOpening((n) => n + 1)
      setGraphOpen(true)
    })
  }

  /** Write the map on screen back into the block it was opened from. */
  const updateKept = async (kept: KeptMap): Promise<string> => {
    if (!openedMap || !vault) throw new Error('This map is no longer open.')
    const { note, source, was } = openedMap
    const changed = `The map in “${note.name}” has changed since you opened it. Open it there again, or choose Keep this map.`
    const unfit = `The card in “${note.name}” cannot hold this map. It may have two lines about the same thing. Choose Keep this map, or change the text of the card.`
    const written = keepMap(kept, { file: note.path, root: vault, resolve: resolveTarget, was })
    if (!written) throw new Error(unkept)
    const done = await navigate(async () => {
      const content = await window.nodebook.readFile(note.path).catch(() => {
        throw new Error(`“${note.name}” could not be read. It may have been moved or deleted.`)
      })
      const next = updateMapBlock(content, source, written.map)
      if (next === 'changed') throw new Error(changed)
      if (next === 'unfit') throw new Error(unfit)
      if (next.content !== content &&
        (await window.nodebook.saveFile(note.path, next.content, content)).status !== 'saved') throw new Error(changed)
      setOpenedMap((opened) => opened && { ...opened, source: next.source, was: written.map })
      if (activeRef.current?.path === note.path) {
        await refreshNote(activeRef.current).catch(() => { /* Gone since: the list will catch up. */ })
        // Closing the map returns to the line below its card, as keeping one does. An
        // older place could now be inside the block. The editor counts a line end as one.
        const below = next.content.slice(0, next.end).replace(/\r\n?/g, '\n').length + 1
        setHistory((h) => keepPlace(h, note.path, { anchor: below, head: below }))
        covered.current = noteEpoch + (next.content === content ? 0 : 1)
      }
      return true
    })
    if (!done) throw new Error('The map was not updated. Try again.')
    return `Updated the map in “${note.name}”.${written.lost ? ` ${lostWords(written.lost)}` : ''}`
  }

  const newFolderIn = (dir: string): void => {
    openPrompt({
      title: 'New folder name',
      onConfirm: (name) => {
        setPrompt(null)
        void window.nodebook.createDir(dir, name).then((p) => {
          if (p) void relist()
        })
      }
    })
  }

  /** Show the open note as it is on disk, under the name it has now. */
  const refreshNote = async (file: MarkdownFile): Promise<void> => {
    const content = await window.nodebook.readFile(file.path)
    if (file.path === activeRef.current?.path && content === getNoteContent()) return
    setActive(file)
    setDoc(content)
    setPendingReveal(null)
    setNoteEpoch((e) => e + 1)
  }

  const answerRevisit = (note: RevisitNote, keep: boolean): Promise<unknown> => navigate(async () => {
    try {
      await window.nodebook.answerRevisit(note.path, note.stamp, localDay(new Date()), keep)
    } catch (err) {
      setError(`Couldn't write your answer to “${note.title}”: ${ipcMessage(err)}`)
      return null
    }
    // The file watcher is ignored meanwhile, so show the new header here.
    if (active?.path === note.path) await refreshNote(active).catch(() => { /* Gone since: the list will catch up. */ })
    return true
  })

  // An outline is a view of notes, and its header is not read.
  const canMark = noteVisible && !/\.map\.md$/i.test(active?.rel ?? '')
  /** Ask for the open note back on a day. The dates go in as an edit, so the reader can
   *  undo them, unsaved text stays, and they are saved with it. */
  const markRevisit = (): void => {
    const text = getNoteContent()
    if (!active || text === null || navigation.current) return
    const marked = markNote(text, localDay(new Date()))
    if (!marked) setError(`Nodebook cannot safely change the block of properties at the top of “${active.name}”.`)
    else if (!marked.changes.length) setDistillDoneNote({ message: `“${active.name}” already comes back on ${marked.day}.` })
    else if (changeNote(text, marked.changes)) setDistillDoneNote({ message: `“${active.name}” comes back on ${marked.day}.` })
  }

  /** Keep Back, Forward, recent notes and Ask's citations on a renamed note or folder. */
  const followRename = (oldPath: string, newPath: string): void => {
    setHistory((h) => renameInHistory(h, oldPath, newPath))
    ask.followRename(oldPath, newPath)
  }

  // One flow for notes, folders and headings. Runs inside `navigate`: unsaved
  // text is on disk before links are counted, and the editor stays paused until
  // it shows the updated note.
  const renameWithLinks = async <P extends RenamePlan & { wrong?: number }, R extends LinkResult>({
    label, plan: makePlan, refusal, warning, rename, follow
  }: {
    label: string
    /** Null when the new name can't be used. */
    plan: () => Promise<P | null>
    refusal?: string
    /** What the reader should know first, beyond the links to update. */
    warning: (plan: P | R) => string
    rename: (withLinks: boolean) => Promise<R | null>
    /** Show the result. */
    follow: (result: R) => Promise<void>
  }): Promise<true | null> => {
    let renamed = false
    const notRenamed = async (problem?: string): Promise<null> => {
      if (problem) setError(problem)
      // The file watcher is ignored during a rename, so catch up with the disk.
      if (activeRef.current && !noteHasChanges()) await refreshNote(activeRef.current).catch(() => {})
      return null
    }
    setError(null)
    try {
      const plan = await makePlan()
      if (!plan) return notRenamed(refusal)
      const warned = warning(plan)
      let decision: 'save' | 'discard' | 'cancel' = 'save'
      if (plan.links) {
        decision = await askToSave(
          `Update ${count(plan.links, 'link')} in ${count(plan.notes, 'note')}?${warned && ` ${warned}`}`,
          'Update', 'Rename only')
      } else if (warned) {
        decision = await askToSave(`Rename “${label}”? ${warned}`, 'Rename')
      }
      if (decision === 'cancel') return notRenamed()
      const result = await rename(decision === 'save')
      if (!result) {
        return notRenamed(`Couldn't rename “${label}”. The name may be taken or the file may be gone.`)
      }
      renamed = true
      if (result.broken + (result.wrong ?? 0) > plan.broken + (plan.wrong ?? 0)) {
        setError(`Renamed “${label}”, but ${warning(result)}`)
      }
      if (result.skipped.length) {
        const more = result.skipped.length - 10
        setError(`Renamed “${label}”, but links were not updated in ${result.skipped.slice(0, 10).join(', ')}` +
          `${more > 0 ? ` and ${more} more` : ''}. These notes changed or could not be written.`)
      }
      await follow(result)
      return true
    } catch (err) {
      if (renamed) {
        setActive(null)
        setDoc(null)
        setError(`Renamed “${label}”, but couldn't reopen the note: ${String(err)}`)
        return true
      }
      return notRenamed(`Couldn't rename “${label}”: ${ipcMessage(err)}`)
    }
  }

  const renameFile = (target: ContextTarget, name: string): Promise<true | null> => {
    const oldPath = pathOf(target)
    const label = labelOf(target)
    return renameWithLinks<RenamePlan, RenameResult>({
      label,
      plan: () => window.nodebook.planRename(oldPath, name),
      refusal: name.trim() === label ? undefined
        : `Couldn't rename “${label}” to “${name}”. The name may be taken or not allowed.`,
      warning: ({ broken }) => broken === 0 ? '' :
        `${count(broken, 'link')} can't point to the new name and will stop working.`,
      rename: (withLinks) => window.nodebook.rename(oldPath, name, withLinks),
      follow: async (result) => {
        const listed = await relist()
        const slashes = (path: string): string => path.replace(/\\/g, '/')
        const wasInside = (path: string): boolean => `${slashes(path)}/`.startsWith(`${slashes(oldPath)}/`)
        const renamedFile = ({ path }: MarkdownFile): MarkdownFile | undefined => {
          const now = wasInside(path) ? result.path + path.slice(oldPath.length) : path
          return listed.find((f) => f.path === now)
        }
        setMapAnchor((file) => file && (renamedFile(file) ?? null))
        setOpenedMap((opened) => opened && { ...opened, note: renamedFile(opened.note) ?? opened.note })
        followRename(oldPath, result.path)
        setCitationOrigin((origin) => {
          const note = origin && renamedFile(origin.note)
          return note ? { ...origin, note } : null
        })
        if (activeRef.current) {
          const file = renamedFile(activeRef.current)
          if (file) await refreshNote(file)
          else if (wasInside(activeRef.current.path)) throw new Error('it is no longer in the vault')
        }
      }
    })
  }

  const renameHeading = (index: number): void => {
    const heading = outline?.headings[index]
    const text = getNoteContent()
    if (!active || !heading || outline.path !== active.path || text === null) return
    const file = active
    const title = outline.headings.findIndex(({ level }) => level === 1) === index
    const fixed = fixedHeading(heading.source, { document: sourceDocument !== null, map: isMap, title })
    if (fixed) return setError(`Couldn't rename “${heading.text}”: ${fixed}`)
    // A heading underlined with `---` can run over several lines.
    const written = heading.source.replace(/\s*\n\s*/g, ' ')
    const ref = { index, source: heading.source }
    openPrompt({
      title: 'Rename heading',
      initialValue: written,
      confirmLabel: 'Rename',
      onConfirm: (words) => {
        setPrompt(null)
        if (words === written) return
        void navigateRef.current(() => renameWithLinks<HeadingRenamePlan, HeadingRenameResult>({
          label: heading.text,
          plan: () => window.nodebook.planHeadingRename(file.path, text, ref, words),
          warning: (found) => [
            'twin' in found && found.twin && 'Another heading here has the same words, and a link opens the first of them.',
            found.broken > 0 && `${count(found.broken, 'link')} can't point to the new words and will stop working.`,
            found.wrong > 0 && `${count(found.wrong, 'link')} will open another heading.`
          ].filter(Boolean).join(' '),
          rename: (withLinks) => window.nodebook.renameHeading(file.path, text, ref, words, withLinks),
          follow: async () => {
            await refreshNote(file)
            setPendingReveal({ path: file.path, heading: index })
          }
        }), 'rename')
      }
    })
  }

  const renameTarget = (target: ContextTarget): void => {
    openPrompt({
      title: 'Rename',
      initialValue: labelOf(target),
      confirmLabel: 'Rename',
      onConfirm: (name) => {
        setPrompt(null)
        void navigateRef.current(() => renameFile(target, name), 'rename')
      }
    })
  }

  const deleteTarget = (target: ContextTarget): void => {
    const path = pathOf(target)
    const label = labelOf(target)
    const note = activeWithin(target)
    const hasDraft = note !== null && noteHasChanges()
    setConfirm({
      message: hasDraft
        ? `Move “${label}” to the Trash and discard unsaved changes to “${note.name}”?`
        : `Move “${label}” to the Trash?`,
      confirmLabel: 'Move to Trash',
      onConfirm: () => {
        setConfirm(null)
        const affected = activeWithin(target)
        if (affected && noteHasChanges() && affected.path !== (hasDraft ? note.path : null)) {
          deleteTarget(target)
          return
        }
        const remove = async (): Promise<true | null> => {
          try {
            if (!(await window.nodebook.deletePath(path))) {
              setError(`Couldn't move “${label}” to the Trash.`)
              return null
            }
            if (affected) {
              setActive(null)
              setDoc(null)
            }
            await relist()
            return true
          } catch (err) {
            setError(`Couldn't finish moving “${label}” to the Trash: ${String(err)}`)
            return null
          }
        }
        if (affected) void navigateRef.current(remove, 'discard-note')
        else void remove()
      }
    })
  }

  const onTreeContextMenu = (target: ContextTarget, x: number, y: number): void => {
    const dir = dirOf(target)
    const items: ContextMenuItem[] = [
      { label: 'New note', onClick: () => newNoteIn(dir) },
      { label: 'New folder', onClick: () => newFolderIn(dir) }
    ]
    if (target.kind !== 'root') {
      items.push({ label: 'Rename', onClick: () => renameTarget(target) })
      items.push({ label: 'Delete', onClick: () => deleteTarget(target) })
    }
    setMenu({ x, y, items })
  }

  // The heading the cursor is under, where the text of the note is on screen.
  const currentHeading = noteVisible && !mapOutline && outline?.path === active.path ? outline.current : -1
  const hasHeading = currentHeading >= 0

  // The native menu follows the visible pane, since maps can keep a note open
  // behind them. Main rebuilds it only when availability changes.
  const menuState = useMemo<MenuState>(() => ({
    hasVault: vault !== null,
    hasNote: noteVisible,
    canMark,
    canSave,
    canAsk: talk.canAsk,
    distilling: distillBusy,
    canGoBack,
    canGoForward,
    hasHeading
  }), [vault, noteVisible, canMark, canSave, talk.canAsk, distillBusy, canGoBack, canGoForward, hasHeading])
  useEffect(() => window.nodebook.setMenuState(menuState), [menuState])

  const startDistilling = useCallback(
    async (start: () => Promise<DistillRunResult>, options: {
      runId?: string
      estimate?: DistillEstimate['full']
    }) => {
      const owner = currentVault.current
      if (!owner || switchingVault.current || activeDistill.current) return
      const startView = navigationVersion.current
      setDistillEstimate(options.estimate ?? null)
      setDistillDoneNote(null)
      await runCommand({
        initial: { runId: options.runId, phase: options.runId ? 'resuming' : 'starting', done: 0, total: 0 },
        isCurrent: () => currentVault.current === owner && !switchingVault.current,
        subscribe: (report) => window.nodebook.onDistillProgress((id, progress) => {
          report(id, options.runId && progress.phase === 'starting' ? { ...progress, phase: 'resuming' } : progress)
        }),
        execute: start,
        onComplete: (res) => {
          // A delayed or failed list refresh must never make a completed run resumable again.
          replaceRuns(currentRuns.current.map((run) => run.id === res.runId
            ? { ...run, notes: res.stats.notes, unfinished: false, reading: res.reading }
            : run))
          if (!researchVault && navigationVersion.current === startView && !navigation.current &&
              !noteHasChanges() && !configHasChanges()) {
            setGraphOpen(false)
            setAskOpen(false)
            setRevisitOpen(false)
            setReaderOrigin(null)
            setDistillRun({ runId: res.runId, opening: ++bookOpening.current })
          }
          // Always say what happened: the run is STAGED, not in the vault — and a
          // zero-note run must explain itself instead of showing a blank map.
          const s = res.stats
          // What the quote check did, in plain words — the same list explains a
          // zero-note run and annotates a good one, so a drop is never silent.
          const why: string[] = []
          const d = s.droppedByReason
          if (d.noEvidence > 0) why.push(`${d.noEvidence} point${d.noEvidence === 1 ? '' : 's'} had no quote`)
          if (d.notFound > 0)
            why.push(
              `${d.notFound} quote${d.notFound === 1 ? " wasn't" : "s weren't"} found in the document`
            )
          if (d.ambiguous > 0)
            why.push(
              `${d.ambiguous} quote${d.ambiguous === 1 ? '' : 's'} matched in more than one place`
            )
          if (s.recovered > 0)
            why.push(
              `${s.recovered} quote${s.recovered === 1 ? ' was' : 's were'} found under a different passage and kept`
            )
          const preserved = res.figures?.length ?? 0
          const onlyFigures = preserved > 0 && s.chunks === 0
          const summary = s.notes === 0
            ? `No notes were staged with matching source quotes from “${res.sourceName}”.`
            : `Staged ${s.notes} note${s.notes === 1 ? '' : 's'} from “${res.sourceName}”.`
          setDistillDoneNote({
            message: [
              onlyFigures ? `Staged the source document and figures from “${res.sourceName}”.` : summary,
              figureCoverageText(preserved, res.figureCoverage?.skipped, res.figureCoverage?.uninspectedPages),
              readingCoverageText(res.reading, onlyFigures),
              ...why
            ].filter(Boolean).join(' '),
            staged: { runId: res.runId, owner, canMerge: s.notes > 0 || onlyFigures }
          })
        },
        onError: (reason, pauseRequested) => {
          if (pauseRequested) {
            setDistillDoneNote({
              message: 'Distilling paused. Completed steps are saved. Choose Resume under “Distilled notes” to continue.'
            })
          } else setError(reason instanceof Error ? reason.message : String(reason))
        },
        afterRun: () => refreshRuns(owner)
      })
    },
    [activeDistill, configHasChanges, noteHasChanges, refreshRuns, replaceRuns, researchVault, runCommand]
  )

  const pauseDistilling = (): Promise<void> => pauseCommand(
    window.nodebook.distillCancel, (err) => setError(`Couldn't pause distilling: ${String(err)}`)
  )

  const discardImport = useCallback((id: string) => {
    if (pendingImport.current === id) pendingImport.current = null
    setReadingPlan((pending) => pending?.docId === id ? null : pending)
    setPreparingImport((pending) => pending === id ? null : pending)
    void window.nodebook.distillDiscardPick(id).catch(() => {})
  }, [])

  const startPreparedReading = useCallback(async (
    docId: string, focus: string, encoding: string | undefined, estimate: DistillEstimate,
    mode?: 'full' | 'sample'
  ) => {
    if (pendingImport.current !== docId) return
    pendingImport.current = null
    setReadingPlan(null)
    try {
      if (activeDistill.current) {
        setError('Distilling is already in progress. Try again after it finishes or pauses.')
        return
      }
      await startDistilling(() => window.nodebook.distillRun(docId, focus, encoding, estimate.preparedId, mode), {
        estimate: mode === 'sample' ? estimate.sample : estimate.full
      })
    } finally {
      discardImport(docId)
    }
  }, [activeDistill, discardImport, startDistilling])

  const estimateThenRun = useCallback(
    async (docId: string, focus: string, encoding?: string, previewed?: DistillEstimate) => {
      // Text imports use the exact preview the reader approved. Other formats
      // are prepared here after the focus has been chosen.
      let estimate: DistillEstimate
      setPreparingImport(docId)
      try {
        estimate = previewed && !focus ? previewed :
          await window.nodebook.distillEstimate(docId, focus, encoding, previewed?.preparedId)
      } catch (err) {
        if (pendingImport.current !== docId) return
        discardImport(docId)
        setError(`Couldn’t prepare this import. ${err instanceof Error ? err.message : String(err)}`)
        return
      }
      if (pendingImport.current !== docId) return
      setPreparingImport(null)
      if (estimate.vault && !estimate.vault.destination) {
        discardImport(docId)
        setError('Choose a chat provider in Settings before distilling the vault.')
        return
      }
      if (estimate.vault || estimate.requiresChoice || estimate.pdf?.missing.length ||
          estimate.figureCoverage?.skipped || estimate.figureCoverage?.uninspectedPages) {
        setReadingPlan({ docId, focus, encoding, estimate })
        return
      }
      await startPreparedReading(docId, focus, encoding, estimate)
    },
    [discardImport, startPreparedReading]
  )

  const runDistill = useCallback(async (kind: 'document' | 'vault' = 'document') => {
    const owner = currentVault.current
    if (!owner || switchingVault.current || activeDistill.current || pickingImport.current) return
    pickingImport.current = true
    try {
      // Main hands back an opaque id for the picked document, never a path.
      const doc = await (kind === 'vault' ? window.nodebook.distillPickVault() : window.nodebook.distillPick())
      if (!doc) return
      if (currentVault.current !== owner || switchingVault.current || activeDistill.current) {
        discardImport(doc.id)
        return
      }
      if (pendingImport.current) discardImport(pendingImport.current)
      pendingImport.current = doc.id
      setImportDocument(doc)
    } catch (err) {
      if (currentVault.current === owner && !switchingVault.current) {
        setError(`Couldn’t prepare the ${kind}: ${ipcMessage(err)}`)
      }
    } finally {
      pickingImport.current = false
    }
  }, [activeDistill, discardImport])

  // Carry on a run that was cancelled or interrupted, from its own checkpoint.
  const resumeStagedRun = useCallback(
    (runId: string) => {
      if (discardingRuns.current.has(runId) || !currentRuns.current.some((r) => r.id === runId && r.unfinished)) return
      void startDistilling(() => window.nodebook.distillResume(runId), { runId })
    },
    [startDistilling]
  )

  // Reopen a staged run's map from the sidebar list (a closed run map used to
  // be unreachable — the run looked lost even though it was staged on disk).
  const openStagedRun = useCallback(
    (id: string, owner = currentVault.current) => {
      const canOpen = (): boolean => owner !== null && currentVault.current === owner && !switchingVault.current &&
        activeDistill.current?.runId !== id && !discardingRuns.current.has(id) &&
        currentRuns.current.some((run) => run.id === id && !run.unfinished)
      if (!canOpen()) return
      void navigate(() => {
        if (!canOpen()) return null
        setGraphOpen(false)
        setAskOpen(false)
        setRevisitOpen(false)
        setHelpOpen(false)
        setSettingsOpen(false)
        setReaderOrigin(null)
        setDistillRun({ runId: id, opening: ++bookOpening.current })
      })
    },
    [activeDistill, navigate]
  )

  const importBook = useCallback(() => {
    const owner = currentVault.current
    if (!owner || switchingVault.current || activeDistill.current) return
    void navigate(async () => {
      try {
        const id = await window.nodebook.bookImport()
        if (!id || currentVault.current !== owner || switchingVault.current) return null
        await refreshRuns(owner)
        setGraphOpen(false)
        setAskOpen(false)
        setRevisitOpen(false)
        setHelpOpen(false)
        setSettingsOpen(false)
        setReaderOrigin(null)
        setDistillRun({ runId: id, opening: ++bookOpening.current })
      } catch (err) {
        if (currentVault.current === owner && !switchingVault.current) {
          setError(`Couldn’t open these distilled notes. ${err instanceof Error ? err.message : String(err)}`)
        }
        return null
      }
    })
  }, [activeDistill, navigate, refreshRuns])

  const discardStagedRun = useCallback(
    (run: DistillRunInfo) => {
      const owner = currentVault.current
      const canDiscard = (): boolean => currentVault.current === owner && !switchingVault.current &&
        activeDistill.current?.runId !== run.id && !discardingRuns.current.has(run.id) &&
        currentRuns.current.some((entry) => entry.id === run.id &&
          entry.unfinished === run.unfinished && entry.merged === run.merged)
      if (!canDiscard()) return
      setConfirm({
        discardRunId: run.id,
        message: run.unfinished
          ? `Discard the paused distillation “${run.id}”? What it has read so far is lost, and it can't be resumed.`
          : `Discard the distilled notes “${run.id}”? The staged notes are deleted${
              run.merged
                ? ' (notes already merged into your vault stay, but Undo stops working)'
                : ''
            }.`,
        confirmLabel: 'Discard',
        onConfirm: () => {
          setConfirm(null)
          if (!canDiscard()) return
          const removing = discardingRuns.current
          removing.add(run.id)
          void (async () => {
            try {
              await window.nodebook.distillRemove(run.id)
              if (currentVault.current !== owner || switchingVault.current) return
              replaceRuns(currentRuns.current.filter(({ id }) => id !== run.id))
              setDistillDoneNote((notice) => notice?.staged?.runId === run.id ? null : notice)
              setDistillRun((cur) => (cur?.runId === run.id ? null : cur))
              setReaderOrigin((cur) => cur?.book?.runId === run.id ? null : cur)
              await refreshRuns(owner)
            } catch (err) {
              if (currentVault.current === owner && !switchingVault.current) {
                setError(`Couldn't discard “${run.id}”: ${String(err)}`)
              }
            } finally {
              removing.delete(run.id)
            }
          })()
        }
      })
    },
    [activeDistill, refreshRuns, replaceRuns]
  )

  // Merge a run into the vault (an explicit, confirmed, reversible write). The
  // plan comes first: the dialog says what would happen — and, for a note whose
  // name you already use, asks whether the two are really the same thing.
  const [mergeBusy, setMergeBusy] = useState<{
    run: NonNullable<typeof distillRun>; label: string
  } | null>(null)
  const mergeStatus = runMerge?.run === distillRun ? runMerge : null
  const currentMergeWork = mergeBusy?.run === distillRun ? mergeBusy : null
  const mergeDistillRun = (): void => {
    if (!distillRun || !mergeStatus || mergeStatus.status.merged || currentMergeWork) return
    const work = { run: distillRun, label: 'Planning…' }
    setMergeBusy(work)
    void window.nodebook.distillMergePlan(distillRun.runId).then((plan) => {
      if (currentDistillRun.current === distillRun) setMergePlan({ run: distillRun, plan })
    }).catch((err) => {
      if (currentDistillRun.current === distillRun) setError(String(err))
    }).finally(() => setMergeBusy((active) => active === work ? null : active))
  }

  // A merge or undo can finish after the reader has moved to another book.
  const applyMergeStatus = (runId: string, status: DistillMergeStatus): void => {
    const displayed = currentDistillRun.current
    if (displayed?.runId !== runId) return
    mergeRead.current++
    setRunMerge({ run: displayed, status, dismissed: false })
  }
  const confirmMerge = async (runId: string, sameAs: string[]): Promise<void> => {
    if (!distillRun || distillRun.runId !== runId || currentMergeWork) return
    const owner = currentVault.current
    const work = { run: distillRun, label: 'Merging…' }
    setMergeBusy(work)
    setMergePlan(null)
    try {
      await window.nodebook.distillMerge(runId, { sameAs })
      const status = await window.nodebook.distillMergeStatus(runId)
      if (currentVault.current !== owner || switchingVault.current) return
      applyMergeStatus(runId, status)
      setDistillDoneNote((notice) => notice?.staged?.runId === runId ? null : notice)
      void refreshRuns(owner)
    } catch (err) {
      if (currentVault.current === owner && !switchingVault.current) setError(String(err))
    } finally {
      setMergeBusy((active) => active === work ? null : active)
    }
  }
  const undoMerge = async (): Promise<void> => {
    if (!distillRun || !mergeStatus?.status.merged || currentMergeWork) return
    const owner = currentVault.current
    const work = { run: distillRun, label: 'Undoing…' }
    setMergeBusy(work)
    try {
      const r = await window.nodebook.distillUnmerge(distillRun.runId)
      if (currentVault.current !== owner || switchingVault.current) return
      applyMergeStatus(distillRun.runId, { merged: false })
      if (currentDistillRun.current?.runId === distillRun.runId) {
        setDistillDoneNote({
          message: `Undone — ${r.removed} note${r.removed === 1 ? '' : 's'} removed` +
            (r.trashed > 0 ? `, ${r.trashed} edited note${r.trashed === 1 ? '' : 's'} moved to the Trash.` : '.')
        })
      }
      void refreshRuns(owner)
    } catch (err) {
      if (currentVault.current === owner && !switchingVault.current) setError(`Couldn't undo the merge: ${String(err)}`)
    } finally {
      setMergeBusy((active) => active === work ? null : active)
    }
  }

  useEffect(() => {
    const request = ++mergeRead.current
    setMergePlan(null)
    if (!distillRun) return
    const owner = currentVault.current
    const isCurrent = (): boolean => owner === currentVault.current && !switchingVault.current &&
      currentDistillRun.current === distillRun && request === mergeRead.current
    void window.nodebook.distillMergeStatus(distillRun.runId).then((status) => {
      if (isCurrent()) setRunMerge((previous) => ({
        run: distillRun, status,
        dismissed: previous?.run === distillRun && previous.status.merged && status.merged && previous.dismissed
      }))
    }).catch((err) => {
      if (isCurrent()) setError(`Couldn't check whether these notes were merged: ${String(err)}`)
    })
  }, [distillRun])

  const showActiveMap = useCallback((wholeVault = false) => {
    if (!wholeVault && !active) return
    void navigate(() => {
      setReaderOrigin(null)
      mapLauncher.current = wholeVault ? document.querySelector('.vault-map-link') : document.querySelector('.graph-open-btn')
      setMapAnchor(active)
      setStartGlobal(wholeVault)
      setOpenedMap(null)
      setSettingsOpen(false)
      setHelpOpen(false)
      setAskOpen(false)
      setRevisitOpen(false)
      setDistillRun(null)
      setGraphOpening((n) => n + 1)
      setGraphOpen(true)
    })
  }, [active, navigate])

  const focusSearch = (): void => {
    searchRef.current?.focus()
    // Select the words, so typing replaces them.
    searchRef.current?.select()
  }
  const searchFor = (text: string): void => {
    if (text !== query) {
      setQuery(text)
      setResults([])
      setFigureHits([])
    }
    searchRef.current?.focus()
  }
  // One place runs a command, whether it came from the menu or the ⌘K box.
  const runCommandByName = (cmd: string, arg?: string): void => {
    // ⌘E toggles writing (Live) ⇄ Reading; ⌘1/2/3 pick a mode.
    if (cmd === 'toggle-read' && noteVisible) setEditorMode(editorMode === 'reading' ? 'live' : 'reading')
    else if (cmd === 'mode-code' && noteVisible) setEditorMode('code')
    else if (cmd === 'mode-live' && noteVisible) setEditorMode('live')
    else if (cmd === 'mode-reading' && noteVisible) setEditorMode('reading')
    else if (cmd === 'help') openHelp(arg)
    else if (cmd === 'export-pdf' && noteVisible) void exportPdf()
    else if (cmd === 'print' && noteVisible) {
      void fillPrint().then((ready) => { if (ready) window.print() })
    } else if (cmd === 'save') {
      saveCurrent()
    } else if (cmd === 'settings') void openSettings()
    else if (cmd === 'new-vault') void newVault()
    else if (cmd === 'open-vault-dialog') void openVault()
    else if (cmd === 'open-vault') {
      if (arg) void enterVault(arg)
    } else if (cmd === 'new-note') {
      if (vault) newNoteIn(vault)
    } else if (cmd === 'map' && noteVisible) {
      showActiveMap()
    } else if (cmd === 'distill') {
      void runDistill()
    } else if (cmd === 'ask') {
      if (talk.canAsk) openAsk()
      else void openSettings()
    } else if (!document.querySelector('[role="dialog"][aria-modal="true"]')) {
      // These need the window, so an open dialog comes first.
      if (cmd === 'suggest-outline') suggestOutlineHere()
      else if (cmd === 'rename-heading' && currentHeading >= 0) renameHeading(currentHeading)
      else if (cmd === 'find-note' && vault) {
        pickedBefore.current = readPickedText()
        setQuickOpen(true)
      } else if (cmd === 'new-note-from-selection' && noteVisible) {
        newNoteFromSelection(quickOpen ? pickedBefore.current : readPickedText())
      } else if (cmd === 'search-text') focusSearch()
      else if (cmd === 'today') void openToday()
      else if (cmd === 'revisit' && vault) openRevisit()
      else if (cmd === 'revisit-this' && canMark) markRevisit()
      else if (cmd === 'go-back') goBack()
      else if (cmd === 'go-forward') goForward()
    }
  }
  // A suggested outline starts from what is on screen.
  const startOutline = async (start: OutlineStart): Promise<void> => {
    const trigger = document.activeElement
    if (noteVisible) {
      // The suggestion reads saved notes, so unsaved text comes first.
      const text = noteSaver.getContent()
      if (await navigate(() => true) === null) return
      const saved = noteSaver.getContent()
      if (saved !== text) {
        // Discarded. The editor owns its text, so it starts again from the saved one.
        setDoc(saved)
        setPendingReveal(null)
        setNoteEpoch((e) => e + 1)
      }
    }
    outlineTrigger.current = trigger instanceof HTMLElement && trigger !== document.body ? trigger : null
    setOutlineStart(start)
  }
  const suggestOutlineHere = (): void => {
    // A map's own button knows what the map shows.
    const button = [...document.querySelectorAll<HTMLButtonElement>('.suggest-outline')]
      .find((element) => element.getClientRects().length > 0)
    if (button) button.click()
    else if (vault) void startOutline(noteVisible ? { centre: active.path } : {})
  }
  // Close the dialog before acting: that puts the focus back where it was.
  const closeOutline = (): void => {
    flushSync(() => setOutlineStart(null))
    // Saving the note first takes the focus from it, so the dialog had none to give back.
    if (document.activeElement === document.body) outlineTrigger.current?.focus({ preventScroll: true })
  }
  const openOutlineNote = ({ path, title }: { path: string; title: string }): void => {
    closeOutline()
    if (outlineStart?.runId) bookMap.current?.openNote(path, title)
    else openPathInEditor(path, outlineTrigger.current ?? undefined)
  }
  const openSavedOutline = async ({ path, skipped }: { path: string; skipped: string[] }): Promise<void> => {
    closeOutline()
    const file = (await relist()).find((f) => f.path === path)
    if (file) await openFile(file, 'editor', outlineTrigger.current ?? undefined)
    else setError('The outline was saved, but it could not be opened.')
    if (skipped.length) {
      const names = skipped.map((note) => noteByPath.get(note)?.name ?? note.split(/[/\\]/).pop())
      setDistillDoneNote({ message: `Not added to the outline, because no link can lead there: ${names.join(', ')}.` })
    }
  }
  // Close the box before acting: that puts the focus back where it was.
  const closeQuickOpen = (): void => flushSync(() => setQuickOpen(false))
  const onMenuCommand = useRef<(cmd: string, arg?: string) => void>(() => {})
  onMenuCommand.current = (cmd, arg) => {
    if (quickOpen) closeQuickOpen()
    // ⌘K again only closes the box.
    if (!quickOpen || cmd !== 'find-note') runCommandByName(cmd, arg)
  }
  useEffect(() => window.nodebook.onMenuCommand((cmd, arg) => onMenuCommand.current(cmd, arg)), [])

  const recentNotes = useMemo(
    // The note on screen is left out, so ⌘K then Enter returns to the one before it.
    () => history.recent.flatMap((path) => (path !== shownPath && noteByPath.get(path)) || []),
    [history.recent, shownPath, noteByPath])
  const quickCommands = useMemo(
    () => APP_COMMANDS.filter((c: AppCommand) => c.cmd !== 'find-note' && c.enabled?.(menuState) !== false),
    [menuState])
  const chooseQuickRow = (row: QuickRow): void => {
    closeQuickOpen()
    if (row.kind === 'command') runCommandByName(row.command.cmd, row.command.arg)
    else if (row.kind === 'search') searchFor(row.text)
    else if (row.file.path !== shownPath) {
      placeToShow.current = { path: row.file.path, place: NOTE_START, focus: true }
      void openFile(row.file).then((content) => {
        if (content === null) placeToShow.current = null
      })
    }
  }

  // The right panel (backlinks) only shows when editing a note; collapse the grid
  // to two columns otherwise (map / settings / help / empty) so the centre fills
  // the width instead of leaving a blank third column.
  const showRightPanel = noteVisible
  /** The result to highlight: the open note, or else the one opened last from this search. */
  const openedPath = results.some(({ path }) => path === active?.path) || openedHit?.query !== query
    ? active?.path
    : openedHit.path
  const mapPaneVisible = !askOpen && !revisitOpen && !helpOpen && !settingsOpen
  const bookVisible = mapPaneVisible && !!distillRun
  const stagedNotice = distillDoneNote?.staged
  const openNoticeBook = stagedNotice && bookVisible && distillRun.runId === stagedNotice.runId
  const canOpenNoticeBook = stagedNotice && stagedNotice.owner === currentVault.current &&
    !openNoticeBook && !navigating && !discardingRuns.current.has(stagedNotice.runId) &&
    activeDistill.current?.runId !== stagedNotice.runId &&
    stagedRuns.some((run) => run.id === stagedNotice.runId && !run.unfinished)
  const graphVisible = mapPaneVisible && graphOpen && !distillRun
  const mountedBook = distillRun ?? readerOrigin?.book
  const bookInfo = stagedRuns.find((run) => run.id === mountedBook?.runId)
  const readingWarnings = readingPlan ? [
    readingPlan.estimate.pdf && describePdfExtraction(readingPlan.estimate.pdf),
    figureCoverageText(readingPlan.estimate.figures?.length, readingPlan.estimate.figureCoverage?.skipped,
      readingPlan.estimate.figureCoverage?.uninspectedPages)
  ].filter(Boolean).join(' ') : ''
  const mountVaultMap = graphOpen || readerOrigin?.book === null
  const appControls = (
    <span className="app-controls">
      <StatusSelect kind="theme" prefix="Appearance: " title="App theme" value={themeMode}
        options={THEME_OPTIONS} onChange={pickThemeMode} />
      <TelemetryWidget enabled={telemetryOn} />
    </span>
  )
  const utilityFooter = !graphVisible && !bookVisible &&
    (settingsOpen || helpOpen || askOpen || revisitOpen || !active || doc === null)

  return (
    <OpenFigure.Provider value={setViewFigure}>
    <div className={`app${showRightPanel ? '' : ' app--no-right'}`}>
      <aside className="sidebar">
        <div className="sidebar-controls">
          {vault && (
            <div className="vault-bar">
              <div className="vault-path" title={vault}>{vault.split('/').pop()}</div>
              <button type="button" className="history-btn" aria-label="Back" disabled={!canGoBack}
                title={`Back (${isMac ? '⌥⌘←' : 'Ctrl+Alt+Left'})`} onMouseDown={keepInResults} onClick={goBack}>‹</button>
              <button type="button" className="history-btn" aria-label="Forward" disabled={!canGoForward}
                title={`Forward (${isMac ? '⌥⌘→' : 'Ctrl+Alt+Right'})`} onMouseDown={keepInResults} onClick={goForward}>›</button>
            </div>
          )}
          <div className="vault-switcher">
            <button className="open-btn" onClick={openVault}>
              Open vault
            </button>
            <button className="open-btn" onClick={newVault}>
              New vault
            </button>
          </div>
          {vault && (
            <div className="vault-actions">
              <button className="vault-map-link" type="button" onClick={() => showActiveMap(true)}>
                Whole vault map
              </button>
              <button className="vault-map-link" type="button" onClick={() => void runDistill('vault')}
                disabled={navigating || distillBusy || !!preparingImport}>
                Distill vault…
              </button>
              <button className="vault-map-link" type="button" disabled={navigating}
                aria-disabled={!!researchVault}
                onClick={() => {
                  if (researchVault || !currentVault.current || switchingVault.current) return
                  navigationVersion.current += 1
                  setDistillDoneNote((notice) => notice?.staged ? null : notice)
                  setResearchVault(currentVault.current)
                }}>
                Research a topic…
              </button>
            </div>
          )}
          {vault && (
            <input
              ref={searchRef}
              className="search-box"
              placeholder={`Search notes…  ${isMac ? '⇧⌘F' : 'Ctrl+Shift+F'}`}
              value={query}
              aria-label="Search notes"
              onChange={(e) => {
                setQuery(e.target.value)
                setResults([])
                setFigureHits([])
              }}
              onKeyDown={(e) => {
                if (!results.length && !figureHits.length) return
                const first = searchList.current?.querySelector<HTMLButtonElement>('.search-hit')
                if (e.key === 'ArrowDown' && first) {
                  e.preventDefault()
                  first.focus()
                } else if (e.key === 'Enter') {
                  e.preventDefault()
                  first?.click()
                }
              }}
            />
          )}
          {vault && <TalkPanel talk={talk} distilling={distillBusy} />}
          {vault &&
            (talk.canAsk ? (
              <button className="ask-open-btn" onClick={openAsk}>
                💬 Ask your notes
              </button>
            ) : (
              // Same setup-CTA pattern as semantic search (shared styling, own
              // class): the feature is real but needs a provider — route to
              // Settings instead of hiding it.
              <button className="ask-cta" onClick={openSettings}>
                💬 Ask your notes — set up a chat provider{' '}
                <span className="talk-cta-note">
                  (Ollama or your ChatGPT plan's Codex app work)
                </span>
              </button>
            ))}
          {vault && (
            <div className="runs-section">
              <div className="runs-header">Distilled notes</div>
              <button type="button" className="import-book-button" onClick={importBook} disabled={navigating || distillBusy}>
                Open distilled notes…
              </button>
              {stagedRuns.map((r) => {
                const label = r.title ?? r.id
                const activity = distilling?.runId === r.id ? distilling : null
                const discardDisabled = !!activity || discardingRuns.current.has(r.id)
                const openDisabled = discardDisabled || (r.unfinished && distillBusy)
                let status = r.merged ? 'merged' : `${r.notes} note${r.notes === 1 ? '' : 's'}`
                if (r.unfinished) status = 'paused'
                if (activity) {
                  status = activity.phase === 'resuming' ? 'resuming' : 'distilling'
                  if (activity.settled) status = 'finishing'
                  if (activity.pausing) status = 'pausing'
                }
                const open = (): void => {
                  if (openDisabled) return
                  if (r.unfinished) resumeStagedRun(r.id)
                  else openStagedRun(r.id)
                }
                return (
                  <div
                    key={r.id}
                    className="run-item" data-run-id={r.id}
                    role="group"
                    aria-label={`Distilled notes for ${label}`}
                    data-open-disabled={openDisabled}
                    tabIndex={-1}
                    onClick={(e) => {
                      if (e.detail <= 1 && !(e.target as HTMLElement).closest('button')) open()
                    }}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget || e.repeat || (e.key !== 'Enter' && e.key !== ' ')) return
                      e.preventDefault()
                      open()
                    }}
                  >
                    <button
                      className="run-item-open"
                      type="button"
                      aria-label={activity ? `${label}, ${status}` : `${r.unfinished ? 'Resume distilling' : 'Open notes for'} ${label}`}
                      disabled={openDisabled}
                      onClick={(e) => {
                        if (e.detail <= 1) open()
                      }}
                    >
                      <span className="run-item-name" title={label}>{label}</span>
                      <span className="run-item-meta">{r.sourceKind === 'vault' ? `Vault · ${status}` : status}</span>
                    </button>
                    {r.unfinished && !activity && (
                      <button
                        className="run-item-resume"
                        type="button"
                        title="Resume distilling"
                        disabled={openDisabled}
                        onClick={(e) => {
                          if (e.detail <= 1) open()
                        }}
                      >
                        Resume
                      </button>
                    )}
                    <button
                      className="run-item-del"
                      type="button"
                      aria-label={`Discard ${r.unfinished ? 'paused distillation' : 'notes'} for ${label}`}
                      title={r.unfinished ? 'Discard paused distillation' : 'Discard notes'}
                      disabled={discardDisabled}
                      onClick={() => discardStagedRun(r)}
                    >
                      ✕
                    </button>
                    {r.focus && (
                      <span className="run-item-focus" title={r.focus}>
                        Focus: {r.focus}
                      </span>
                    )}
                    {!!r.themes?.length && (
                      <span className="run-item-themes" title={r.themes.join(' · ')}>
                        {r.themes.join(' · ')}
                      </span>
                    )}
                  </div>
                )
              })}
            </div>
          )}
        </div>
        {results.length > 0 && readNoteList(query).conditions.length > 0 && (
          <button type="button" className="keep-list" disabled={navigating} onClick={() => keepList(query.trim())}
            title={canKeepHere ? 'Put this list in the open note' : 'Put this list in a new note'}>
            Keep this list
          </button>
        )}
        {query.trim() ? (
          <ul className="search-results" ref={searchList}
            onKeyDown={(e) => {
              const row = (e.target as HTMLElement).closest('li')
              if (!row) return
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                const next = row.nextElementSibling as HTMLElement | null
                next?.querySelector<HTMLButtonElement>('.search-hit')?.focus()
              } else if (e.key === 'ArrowUp' || e.key === 'Escape') {
                e.preventDefault()
                const prev = e.key === 'ArrowUp' ? row.previousElementSibling as HTMLElement | null : null
                const target = prev?.querySelector<HTMLButtonElement>('.search-hit') ?? searchRef.current
                target?.focus()
              }
            }}
          >
            {figureHits.map(({ path, figure }, i) => {
              const file = noteByPath.get(path)
              if (!file) return null
              return <li key={`figure-${path}-${figure.id}-${i}`}>
                <button className="search-hit" onClick={async () => {
                  if (await openFile(file) !== null) setViewFigure({ path, id: figure.id, label: figure.label, ref: figure })
                }}>
                  <span className="search-result-title">View figure · {figure.label}</span>
                  <span className="search-result-path">{file.name} · {figure.location}</span>
                </button>
              </li>
            })}
            {!results.length && !figureHits.length ? (
              <li className="search-empty">No matches.</li>
            ) : (
              results.map((hit) => {
                const f = noteByPath.get(hit.path)
                return (
                  <li
                    key={hit.path}
                    className={openedPath === hit.path ? 'active' : ''}
                  >
                    <button type="button" className="search-hit"
                      aria-current={openedPath !== hit.path ? undefined : active?.path === hit.path ? 'page' : 'true'}
                      disabled={!f} onClick={() => { if (f) openHit(hit, f) }}>
                      <span className="search-result-title">
                        {hit.semantic && (
                          <span className="search-result-ai" title="Matched by meaning">
                            ✨{' '}
                          </span>
                        )}
                        {hit.title}
                      </span>
                      <span className="search-result-path">{f?.rel ?? hit.path}</span>
                      {hit.snippet && (
                        <span className="search-result-snippet">{renderSnippet(hit.snippet)}</span>
                      )}
                    </button>
                    {f && <button className="search-hit-map" type="button"
                      aria-label={`Show ${hit.title} on map`}
                      onClick={(e) => void openFile(f, 'new-map', e.currentTarget)}>Show on map</button>}
                  </li>
                )
              })
            )}
          </ul>
        ) : (
          <FileTree
            files={files}
            dirs={dirs}
            active={active}
            dirty={!settingsOpen && noteSaver.dirty}
            onOpen={openFile}
            onContextMenu={onTreeContextMenu}
          />
        )}
        {/* Settings are app-global (userData/settings.toml), not per-vault — so
            this is always available, even before a vault is opened. */}
        <button className="settings-btn" onClick={openSettings}>
          ⚙ Settings
        </button>
      </aside>

      <main className="editor-pane" inert={navigating}>
        {mountedBook && (
          <div className="reader-map-host" hidden={!bookVisible}>
            <BookMap
              ref={bookMap}
              key={`distill-${mountedBook.runId}-${mountedBook.opening}`}
              runId={mountedBook.runId}
              title={bookInfo?.title}
              gallery={bookInfo?.gallery}
              vaultDistill={bookInfo?.sourceKind === 'vault'}
              readingSummary={bookInfo && !bookInfo.unfinished ? readingCoverageText(bookInfo.reading) : undefined}
              exportAction={bookVisible && bookInfo && !bookInfo.unfinished ? (
                <>
                  <button type="button" className="status-btn suggest-outline" disabled={!mergeStatus}
                    onClick={() => void startOutline(mergeStatus?.status.document
                      ? { centre: mergeStatus.status.document } : { runId: mountedBook.runId })}>Suggest an outline…</button>
                  <button type="button" className="status-btn" onClick={() => setExportBook(mountedBook)}>Export notes…</button>
                </>
              ) : undefined}
              themeOverviewThreshold={themeOverviewThreshold}
              active={bookVisible}
              vaultRevision={graphEpoch}
              vaultRoot={vault}
              layoutPreference={mapLayout}
              onLayoutChange={pickMapLayout}
              onOpenVaultNote={openPathInEditor}
              onClose={closeMap}
              mergeAction={bookVisible && mergeStatus && (!mergeStatus.status.merged || mergeStatus.dismissed) ? (
                <button type="button" className="status-btn distill-merge-btn"
                  onClick={mergeStatus.status.merged ? () => void undoMerge() : mergeDistillRun}
                  disabled={!!currentMergeWork}>
                  {currentMergeWork?.label ?? (mergeStatus.status.merged ? 'Undo merge' : 'Merge notes…')}
                </button>
              ) : undefined}
              statusSlot={bookVisible ? appControls : undefined}
            />
          </div>
        )}
        {mountVaultMap && (
          <div className="reader-map-host" hidden={!graphVisible}>
            <GraphView
              key={graphOpening}
              // A kept map brings its own layout, which is not a new preference.
              layoutPreference={openedMap?.layout ?? mapLayout}
              onLayoutChange={openedMap ? (layout) => setOpenedMap({ ...openedMap, layout }) : pickMapLayout}
              initial={openedMap?.initial}
              onKeep={keepThisMap}
              onUpdateKept={openedMap ? updateKept : undefined}
              focusPath={mapAnchor?.path ?? null}
              focusName={mapAnchor?.name ?? 'Whole vault'}
              initialGlobal={startGlobal}
              active={graphVisible}
              vaultRoot={vault}
              talkReady={talk.ready}
              onOpen={openPathInGraph}
              onOpenInEditor={openPathInEditor}
              onSuggestOutline={(centre) => void startOutline({ centre })}
              onClose={closeMap}
              reloadKey={graphEpoch}
              statusSlot={graphVisible ? appControls : undefined}
            />
          </div>
        )}
        {(readerOrigin || citationOrigin || fromRevisit || askStep !== null) && mapPaneVisible && !graphOpen && !distillRun && (
          <div className="reader-return">
            {citationOrigin && <button type="button" className="graph-ctl" onClick={backToCitingNote}>
              ← Back to {citationOrigin.note.name}
            </button>}
            {fromRevisit && <button type="button" className="graph-ctl" onClick={openRevisit}>
              ← Back to Revisit
            </button>}
            {askStep !== null && <button type="button" className="graph-ctl" onClick={() => backToAsk(true)}>
              ← Back to Ask
            </button>}
            {readerOrigin && <button type="button" className="graph-ctl" onClick={() => backToMap(true)}>
              ← Back to {readerOrigin.book ? (bookInfo?.title ?? readerOrigin.book.runId) : 'map'}
            </button>}
          </div>
        )}
        {askOpen ? (
          <AskPanel
            key={vault}
            state={ask}
            takeFocus={askFocus}
            onOpenPassage={openAskPassage}
            openExternal={(url) => void window.nodebook.openExternal(url)}
            onClose={closeAsk}
          />
        ) : revisitOpen ? (
          <RevisitPanel
            key="revisit"
            waiting={navigating}
            reloadKey={graphEpoch}
            onOpen={(path) => {
              const file = noteByPath.get(path)
              if (file) void openFile(file).then((content) => { if (content !== null) setFromRevisit(true) })
            }}
            onAnswer={answerRevisit}
            onClose={() => setRevisitOpen(false)}
          />
        ) : helpOpen ? (
          /* The center pane is one big keyless ternary of look-alike <div>s;
             keys stop React from reusing one branch's DOM for another. That
             reuse is not just cosmetic: the note pane's .print-reader div is
             filled IMPERATIVELY (innerHTML) for Print/Export-PDF, so if a
             later branch reuses that node, the stale print HTML stays inside
             it and (for the settings pane) breaks CodeMirror's viewport
             measurement. Keys make every switch a clean remount. */
          <div className="settings-pane" key="help">
            <div className="settings-header">
              <span className="settings-title">Help — Markdown &amp; Syntax</span>
              <button className="settings-reset" onClick={() => setHelpOpen(false)}>
                Close
              </button>
            </div>
            <div className="settings-body">
              <Editor
                key="help"
                initialDoc={HELP_DOC}
                noteNames={[]}
                onChange={() => {}}
                theme={editorTheme}
                mode="reading"
                onOpenUrl={(url) => void window.nodebook.openExternal(url)}
                revealRange={helpReveal}
              />
            </div>
          </div>
        ) : settingsOpen && settingsDoc !== null ? (
          <div className="settings-pane" key="settings">
            <div className="settings-header">
              <span className="settings-title">Settings</span>
              <div className="settings-actions">
                <button className="settings-view" onClick={switchSettingsView}>
                  {settingsView === 'form' ? 'Edit the file' : 'Back to the form'}
                </button>
                {settingsView === 'file' && (
                  <button
                    className="settings-reveal"
                    onClick={revealDefaults}
                    title="Show every option with its default value, read-only, for reference"
                  >
                    {defaultsDoc !== null ? 'Hide defaults' : 'Reveal defaults'}
                  </button>
                )}
                <button className="settings-reset" onClick={resetSettingsToDefaults}>
                  Reset to defaults
                </button>
                <button className="settings-close" onClick={() => void navigate(() => setSettingsOpen(false))}>Close</button>
              </div>
            </div>
            {settingsError && (
              <div className="settings-error" role="alert">
                {settingsError}
              </div>
            )}
            <div className={`settings-body${defaultsDoc !== null ? ' settings-body--split' : ''}`}>
              {settingsView === 'form' ? (
                <SettingsForm
                  key={`form-${settingsEpoch}`}
                  initialDoc={configSaver.getContent() ?? settingsDoc}
                  onChange={configSaver.onChange}
                  onSave={saveCurrent}
                />
              ) : (
                <ConfigEditor
                  key={`settings-${settingsEpoch}`}
                  initialDoc={configSaver.getContent() ?? settingsDoc}
                  onChange={configSaver.onChange}
                  theme={editorTheme}
                />
              )}
              {defaultsDoc !== null && (
                <aside className="settings-defaults">
                  <div className="settings-defaults-label">Defaults — read-only reference</div>
                  <ConfigEditor initialDoc={defaultsDoc} theme={editorTheme} readOnly />
                </aside>
              )}
            </div>
          </div>
        ) : bookVisible || graphVisible ? null : active && doc !== null ? (
          <div className="note-pane" key="note">
            <div className="note-content">
              {mapOutline ? (
                <MapView key={active.path} content={noteSaver.getContent() ?? doc} onOpen={openLink} />
              ) : (
                <Editor
                  key={`${active.path}#${noteEpoch}`}
                  notePath={active.path}
                  initialDoc={noteSaver.getContent() ?? doc ?? ''}
                  noteNames={noteNames}
                  noteAliases={linkAliases}
                  onChange={noteSaver.onChange}
                  onOpenLink={openLink}
                  onOpenUrl={(url) => void window.nodebook.openExternal(url)}
                  onOpenNote={openPathInEditor}
                  onOpenMap={openKept}
                  resolveLink={resolveLink}
                  linkExists={linkExists}
                  theme={editorTheme}
                  mode={editorMode}
                  revealRange={revealRange}
                  onOutline={(next) => setOutline({ ...next, path: active.path })}
                  onHeadingMissing={(heading) => {
                    setPendingReveal(null)
                    setError(`“${active.name}” has no heading “${heading}”.`)
                  }}
                />
              )}
            </div>
            <div className="status-bar" role="group" aria-label="Editor controls">
              <div className="editor-controls">
                <RevisitDue key={vault} reloadKey={graphEpoch} className="status-btn" onOpen={openRevisit}>
                  Notes to revisit
                </RevisitDue>
                <StatusSelect kind="mode" prefix="View: " title="View mode" value={editorMode}
                  options={isMap ? MAP_MODE_OPTIONS : MODE_OPTIONS} onChange={(v) => setEditorMode(v as ViewMode)} />
                {!isMap && <button type="button" className="status-btn graph-open-btn"
                  title="Show this note in the knowledge map" onClick={() => showActiveMap()}>⊹ Map</button>}
                {isMap && <button type="button" className="status-btn suggest-outline"
                  onClick={() => void startOutline({ outline: active.path })}>Suggest additions…</button>}
              </div>
              {appControls}
            </div>
            {/* Off-screen; populated only for Print / Export-PDF. */}
            <div className="print-reader md-rendered" ref={printRef} />
          </div>
        ) : (
          <div className="empty">
            {vault && files.length === 0 ? (
              <div className="empty-vault">
                <p>This vault has no notes yet.</p>
                <button className="open-btn" onClick={() => newNoteIn(vault)}>New note</button>
                <button className="open-btn" onClick={() => void addExamples()}>Add example notes</button>
              </div>
            ) : vault ? (
              <div className="empty-vault">
                <p>Select a note</p>
                <RevisitDue key={vault} reloadKey={graphEpoch} className="revisit-due" onOpen={openRevisit}>
                  Some notes are due for another look
                </RevisitDue>
              </div>
            ) : 'Open a vault to begin'}
          </div>
        )}
        {utilityFooter && (!settingsOpen || telemetryOn) && (
          <div className="status-bar utility-status-bar" role="group" aria-label="App controls">
            {settingsOpen ? <TelemetryWidget enabled={telemetryOn} /> : appControls}
          </div>
        )}
      </main>

      {showRightPanel && (
        <BacklinksPanel
          key={active.path}
          active={active}
          files={files}
          onOpen={openFile}
          onSearch={searchFor}
          resolveTarget={resolveFile}
          citations={citations}
          document={sourceDocument}
          onOpenOriginal={openOriginal}
          onOpenCitation={openCitation}
          reloadKey={graphEpoch}
          outline={!mapOutline && outline?.path === active.path ? outline : null}
          onOpenHeading={(heading) => setPendingReveal({ path: active.path, heading })}
          onHeadingMenu={(heading, x, y) => setMenu({
            x, y, items: [{ label: 'Rename Heading…', onClick: () => renameHeading(heading) }]
          })}
        />
      )}

      {menu && (
        <ContextMenu x={menu.x} y={menu.y} items={menu.items} onClose={() => setMenu(null)} />
      )}
      {vaultEvidence && <VaultEvidenceDialog evidence={vaultEvidence} onClose={() => setVaultEvidence(null)} />}
      {importDocument && (
        <ImportPrompt key={importDocument.id} document={importDocument} presets={[...FOCUS_LENSES]}
          onCancel={() => {
            discardImport(importDocument.id)
            setImportDocument(null)
          }}
          onConfirm={(focus, encoding, estimate) => {
            setImportDocument(null)
            void estimateThenRun(importDocument.id, focus, encoding, estimate)
          }} />
      )}
      {exportBook && exportBook === distillRun && (
        <BookExportDialog runId={exportBook.runId} vaultDistill={bookInfo?.sourceKind === 'vault'}
          onClose={() => setExportBook(null)} />
      )}
      {readingPlan && !savePrompt && (readingPlan.estimate.requiresChoice ? (
        <ReadingPlanDialog key={readingPlan.docId} estimate={readingPlan.estimate} warnings={readingWarnings}
          preview={(from, size) => window.nodebook.distillEstimate(
            readingPlan.docId, readingPlan.focus, readingPlan.encoding, from.preparedId, size
          )}
          onChoose={(mode, estimate) => void startPreparedReading(
            readingPlan.docId, readingPlan.focus, readingPlan.encoding, estimate, mode
          )}
          onCancel={() => discardImport(readingPlan.docId)} />
      ) : (
        <CommandPreview
          title="Review reading plan"
          description={readingPlan.estimate.vault
            ? `${vaultReadingDisclosure(readingPlan.estimate, 'full')} ${readingSteps(readingPlan.estimate.full.calls)} planned. Your focus and draft note text may also be sent. The result stays staged until you merge it.`
            : readingWarnings}
          onCancel={() => discardImport(readingPlan.docId)}
          actions={<>
            <button className="modal-btn" type="button" onClick={() => discardImport(readingPlan.docId)}>
              Cancel
            </button>
            <button className="modal-btn modal-btn-primary" type="button" onClick={() => void startPreparedReading(
              readingPlan.docId, readingPlan.focus, readingPlan.encoding, readingPlan.estimate
            )}>
              {readingPlan.estimate.vault ? 'Distill vault' :
                readingPlan.estimate.full.calls === 0 ? 'Save figures' : 'Continue with extracted text'}
            </button>
          </>}
        />
      ))}
      {quickOpen && (
        <QuickOpen files={files} aliases={noteAliases} recent={recentNotes} commands={quickCommands}
          onChoose={chooseQuickRow} onClose={() => setQuickOpen(false)} />
      )}
      {outlineStart && vault && (
        <OutlineDialog vault={vault} start={outlineStart} files={files} aliases={noteAliases}
          onOpen={openOutlineNote} onSaved={(result) => void openSavedOutline(result)} onClose={closeOutline} />
      )}
      {prompt && (
        <Prompt
          key={prompt.seq}
          title={prompt.title}
          initialValue={prompt.initialValue}
          placeholder={prompt.placeholder}
          confirmLabel={prompt.confirmLabel}
          presets={prompt.presets}
          maxLength={prompt.maxLength}
          allowEmpty={prompt.allowEmpty}
          onConfirm={prompt.onConfirm}
          onCancel={() => setPrompt(null)}
        >
          {prompt.reason && <p className="modal-reason" role="status">{prompt.reason}</p>}
        </Prompt>
      )}
      {mergePlan && mergePlan.run === distillRun && (
        <MergeDialog
          plan={mergePlan.plan}
          folder={`Distilled/${mergePlan.run.runId}`}
          vaultDistill={bookInfo?.sourceKind === 'vault'}
          onCancel={() => setMergePlan(null)}
          onConfirm={(sameAs) => confirmMerge(mergePlan.run.runId, sameAs)}
        />
      )}
      {savePrompt ? (
        <Confirm
          key={savePrompt.seq}
          message={savePrompt.message}
          confirmLabel={savePrompt.saveLabel}
          secondaryAction={savePrompt.discardLabel ? {
            label: savePrompt.discardLabel,
            onClick: () => savePrompt.resolve('discard')
          } : undefined}
          onConfirm={() => savePrompt.resolve('save')}
          onCancel={() => savePrompt.resolve('cancel')}
        />
      ) : confirm && (
        <Confirm
          message={confirm.message}
          confirmLabel={confirm.confirmLabel}
          safe={confirm.safe}
          onConfirm={confirm.onConfirm}
          onCancel={() => {
            setConfirm(null)
          }}
        />
      )}
      <div className="app-notices">
        {researchVault && (
          <ResearchTopic vault={researchVault.dir} navigating={navigating}
            onClose={() => setResearchVault(null)} onSave={saveResearch} />
        )}
        {preparingImport && !distilling && (
          <CommandProgress label="Preparing document…" action={{
            label: 'Cancel',
            onClick: () => discardImport(preparingImport)
          }} />
        )}
        {distilling && (
          <CommandProgress
            spinning
            plan={distillEstimate && (distillEstimate.calls === 0 ? 'Saving the source and figures.' :
              `Planned reading is ${readingSteps(distillEstimate.calls)} covering ${coveragePercent(distillEstimate.coverage)} of the extracted text.`)}
            label={distilling.pausing ? 'Pausing…' : distilling.settled ? 'Updating distilled notes…' : (
              <>
                Distilling…{' '}
                {({
                  resuming: 'resuming',
                  chunking: 'reading',
                  extracting: 'extracting concepts',
                  finalizing: 'writing notes',
                  themes: 'grouping into themes',
                  done: 'done'
                } as Record<string, string>)[distilling.phase] ?? 'starting'}
                {distilling.total > 0 ? ` (${distilling.done}/${distilling.total})` : ''}
              </>
            )}
            action={distilling.runId ? {
              label: 'Pause',
              title: 'Pause and keep reading progress',
              disabled: distilling.pausing || distilling.settled,
              onClick: () => void pauseDistilling()
            } : undefined}
          />
        )}
        {bookVisible && mergeStatus?.status.merged && !mergeStatus.dismissed && (
          <div className="distill-merged-banner" role="status">
            <span>
              Merged {mergeStatus.status.count} {mergeStatus.status.count === 1 ? 'note' : 'notes'} into{' '}
              <code>{mergeStatus.status.folder}</code>.
            </span>
            <button className="distill-undo" disabled={!!currentMergeWork} onClick={() => void undoMerge()}>
              {currentMergeWork?.label ?? 'Undo'}
            </button>
            <button className="distill-merged-close" aria-label="Dismiss"
              onClick={() => setRunMerge({ ...mergeStatus, dismissed: true })}>✕</button>
          </div>
        )}
        {distillDoneNote && !researchVault && (
          <CommandNotice
            onDismiss={() => setDistillDoneNote(null)}
            action={canOpenNoticeBook ? {
              label: 'Open staged notes',
              onClick: () => openStagedRun(stagedNotice.runId, stagedNotice.owner)
            } : undefined}
          >
            {distillDoneNote.message}
            {openNoticeBook && stagedNotice.canMerge && mergeStatus?.status.merged === false && ' Choose Merge to add them to your vault.'}
          </CommandNotice>
        )}
        {error && (
          <CommandNotice kind="error" onDismiss={() => setError(null)}>{error}</CommandNotice>
        )}
      </div>
      {viewFigure && <FigureDialog
        key={JSON.stringify([viewFigure.path, viewFigure.runId, viewFigure.id, viewFigure.occurrence, viewFigure.ref?.location, viewFigure.ref?.label])}
        target={viewFigure} onClose={() => setViewFigure(null)} />}
    </div>
    </OpenFigure.Provider>
  )
}
