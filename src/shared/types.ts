import type { PdfExtraction } from './pdfExtraction'
import type { FigureCoverage, FigureRef } from './figures'
/** Default local embedding model (a transformers.js/HF Hub repo id):
 *  multilingual-e5-base — ~100 languages in one vector space, so notes retrieve
 *  by meaning whatever language they (or the query) are written in. Asymmetric:
 *  needs the query:/passage: prefixes handled by the renderer embedder (see
 *  src/renderer/src/talk/embedder.ts). Lives in shared/ because both main
 *  (settings defaults) and the renderer (embed fallback) need it — a renderer
 *  copy of this string once drifted stale. */
export const DEFAULT_EMBED_MODEL = 'Xenova/multilingual-e5-base'

/** How long a distill run's focus may be, in characters. Long enough for a
 *  sentence or two, short enough that repeating it in every model call costs
 *  nothing worth measuring. Shared because the field that types it and the
 *  main-side check that enforces it must agree (`main/distill/extract.ts`). */
export const DISTILL_FOCUS_MAX = 300

/** Above this many content notes a themed book opens on its overview by default. */
export const DEFAULT_THEME_OVERVIEW_THRESHOLD = 200

/** A markdown file discovered inside the open vault. */
export interface MarkdownFile {
  /** Absolute path on disk. */
  path: string
  /** Base name without the `.md` extension — the wikilink target. */
  name: string
  /** Vault-relative path, used for display and stable sorting. */
  rel: string
}

/** A note that references a given target, with the relation type carried. */
export interface Backlink {
  source_file: string
  relation: string
}

/** An outbound edge from a note: a `[[link]]` or a `key:: value` field. */
export interface Outbound {
  relation: string
  object: string
  /** The value is text without `[[ ]]`, so it leads nowhere. */
  plain?: true
}

/** A note the user confirmed is the same thing as another (`same_as::`), as the
 *  reading view names it: the file to read, and the name to show. */
export interface SameAsTwin {
  path: string
  name: string
}

/** A node in the derived knowledge graph (a note, or a "ghost" — a linked target
 *  with no file yet). Keyed by the note's *path*, so two notes with one name are
 *  two nodes; a ghost's id is `ghost:<target>`. */
export interface GraphNode {
  /** The note's path — the node's stable id (`ghost:<target>` for a ghost). */
  id: string
  /** The note name, as shown on the map and written inside a `[[link]]`. */
  label: string
  /** Absolute path if it resolves to a real note; null for a ghost. */
  path: string | null
  ghost: boolean
  /** Edge count within the returned slice (drives node size). */
  degree: number
  /** The note the slice is centred on (local map). */
  focus: boolean
  /** In an overlay view, which side this note's *file* came from. Absent in
   *  single-source views, and on ghosts (which have no file on either side). */
  source?: 'vault' | 'run'
  /** Overlay only: a note with this same name also exists on the other side —
   *  a collision a merge would have to decide about, drawn as two dots joined by
   *  a `same_name` edge. */
  sameName?: boolean
  /** Other note names folded into this one because they say `same_as:: [[this]]`
   *  — a decision the user confirmed when merging. Absent when there are none. */
  aliases?: string[]
  /** What the note IS, from its frontmatter `kind:` — `document` for a whole
   *  converted book, `theme` for a topic grouping, `concept`/`claim`/`entity`
   *  for a distilled item. Absent on ghosts and on ordinary notes, so the map
   *  can draw the special ones differently and leave the rest alone. */
  kind?: NoteKind
}

/** The note kinds the index records (mirrors `main/harvest`'s `NoteKind`; the
 *  renderer can't import from main, so the type is declared once here). */
export type NoteKind = 'note' | 'document' | 'theme' | 'concept' | 'claim' | 'entity'

/** A directed edge: `source --relation--> target` (a harvested triple). */
export interface GraphEdge {
  source: string
  target: string
  relation: string
}

/** What to include in a slice of the graph. */
export interface GraphOptions {
  /** How many steps from the focus note. */
  depth?: number
  /** The most nodes without a focus. */
  cap?: number
  showSources?: boolean
  /** Notes, by path, whose neighbours are shown too. */
  expand?: string[]
}

/** A slice of the knowledge graph (local around a focus note, or global). */
export interface GraphData {
  nodes: GraphNode[]
  edges: GraphEdge[]
  /** Candidate nodes available before the global cap; equals `nodes.length`
   *  unless the global view was capped to the highest-degree subset. */
  total?: number
  /** Source-document "hub" nodes dropped because `showSources` was off (a note
   *  distilled from a book all carry `source:: [[book]]`, which otherwise turns
   *  the map into a star). 0 when shown, or when the graph has none. */
  hiddenSources: number
  /** This scope has sources that can be shown or hidden. Stable across the toggle. */
  hasSources?: boolean
  /** Distinct link targets in this slice that matched more than one note (same
   *  name in different folders). The map picked one — the count is how it admits
   *  it guessed. */
  ambiguousTargets: number
  /** The focus and expanded notes that the graph does not have, such as an
   *  outline. They add nothing to the slice. Left out when there are none. */
  absent?: string[]
}

/** A canonical note in the whole vault's derived Themes view. */
export interface VaultThemeNote {
  path: string
  title: string
  relativePath: string
}

export interface VaultThemesData {
  themes: { id: string; label: string; notes: VaultThemeNote[]; examples: string[] }[]
  unmatched: VaultThemeNote[]
  noteCount: number
  embeddedCount: number
}

/** One note in a suggested outline. */
export interface OutlineNote {
  path: string
  title: string
  /** The outline has it. Shown so new notes have a place, never added again. */
  known?: true
  /** Only similar meaning joins it to the note above it, not a link. */
  similar?: true
  /** Whether to tick it at first. Similar notes and all notes under them are not. */
  ticked: boolean
  children: OutlineNote[]
  /** Children not listed. To list more, ask again with this path in `more`. */
  more: number
}

/** A relationship written in a note, as `[[from]] relation [[to]]`. */
export interface OutlineLink {
  from: string
  relation: string
  to: string
}

/** What an outline is missing. With no outline, that is all of it. */
export interface OutlineSuggestion {
  notes: OutlineNote[]
  /** First-level notes not listed. Ask again with `''` in `more`. */
  more: number
  /** Links the tree does not show, strongest first. */
  links: OutlineLink[]
  /** The best-connected notes, to offer as another centre. */
  centres: { path: string; title: string }[]
}

export interface OutlineRequest {
  /** A note to start from. A book starts from its themes. */
  centre?: string
  /** The `.map.md` to add to. */
  outline?: string
  /** A staged run, to suggest from a book that is not merged. */
  runId?: string
  /** Paths to list more notes under. Each mention lists another few. */
  more?: string[]
}

export interface OutlinePreview extends OutlineSuggestion {
  /** The outline's text when this was made. Saving compares the file with it. */
  base: string
  /** Why this cannot be saved, in words for the reader. */
  blocked?: string
}

export interface SaveOutlineRequest {
  /** An existing outline and the `base` its suggestion had, or a new name. A
   *  new outline goes beside the `beside` note, or in the vault's top folder. */
  file: { path: string; base: string } | { name: string; beside?: string }
  /** The ticked notes in tree order, each with the note above it in the tree. */
  notes: { path: string; parent: string | null }[]
  /** The suggestion's links. Only those the notes still have, between notes in
   *  the outline, are used. */
  links: OutlineLink[]
}

export type SaveOutlineResult =
  /** `skipped` are notes no link can name, or that are gone. */
  | { status: 'saved'; path: string; added: number; skipped: string[] }
  | { status: 'taken' }
  /** With `notes`, it is notes that changed and not the outline. */
  | { status: 'changed'; notes?: true }
  | { status: 'refused'; reason: string }

/** A real staged note, identified by its path within the selected run. */
export interface BookNoteRef {
  id: string
  title: string
}

export interface BookThemeSummary {
  id: string
  label: string
  count: number
  examples: BookNoteRef[]
}

export interface BookThemeDetails {
  subthemes: BookThemeSummary[]
  /** Members without sufficient evidence to place in a subtheme. */
  remainder: BookThemeSummary | null
}

export interface BookLinkEvidence {
  pairs: {
    /** The pair is ordered by the requested source and target themes. */
    source: BookNoteRef
    target: BookNoteRef
    /** Each relationship has its own direction. Aliases retain their actual endpoints. */
    relationships: (GraphEdge & { originalSource?: BookNoteRef; originalTarget?: BookNoteRef })[]
  }[]
}

export interface StagedNoteRead {
  content: string
  themeId: string | null
  themeLabel: string | null
  reading?: import('./readingCopy').StagedReading
}

/** A staged book grouped by theme, with one link per pair of connected themes. */
export interface BookOverview {
  themes: BookThemeSummary[]
  links: { source: string; target: string; count: number; strong: boolean }[]
  noteCount: number
  unassignedCount: number
}

/** A full-text search result. */
export interface SearchHit {
  path: string
  title: string
  /** Matching excerpt with `<mark>` around hit terms (FTS5 snippet). */
  snippet: string
  /** Set when this hit was surfaced (or boosted) by semantic/vector match. */
  semantic?: boolean
  /** The note's own text behind the snippet, to find and mark when the note
   *  opens. Absent when only the title or a property matched. */
  passage?: string
}

/** State of the "talk to docs" semantic layer, for the UI. */
export interface TalkStatus {
  vaultId: string | null
  /** Changes when a vector store is replaced or moves to a new embedding space. */
  generation: string | null
  /** The user-facing toggle (settings `[talk] enabled`). */
  enabled: boolean
  /** The embedding width is known and the vector table exists. */
  ready: boolean
  /** Total chunks across the vault. */
  total: number
  /** Chunks still awaiting an embedding (drives the indexing progress UI). */
  pending: number
}

/** A chunk handed to the renderer for embedding. */
export interface TalkChunk {
  id: number
  text: string
}

/** A passage sent to the Ask model. Its ID belongs to this answer only. */
export interface Citation {
  id: string
  path: string
  title: string
  start: number
  end: number
  quote: string
}

/** Returned when an "Ask" stream completes (the answer itself streams as tokens). */
export interface AskResult {
  answer: string
  citations: Citation[]
}

export interface AskRequest {
  id: string
  vaultId: string
  question: string
  generation: string | null
  vector: number[]
}

/** Enabled-state inputs the renderer reports to the main process so the app menu
 *  can grey out actions that don't apply (no vault/note open, no chat provider). */
export interface MenuState {
  /** A vault is open. */
  hasVault: boolean
  /** A note is open in the editor (drives Export/Print/Knowledge Map). */
  hasNote: boolean
  /** That note is not an outline, so it can come back (drives Revisit This Note Later). */
  canMark: boolean
  /** A savable document is open — a note, or the settings editor (drives Save). */
  canSave: boolean
  /** An "Ask" chat provider is configured (drives Ask Your Notes). */
  canAsk: boolean
  /** A distill run is in flight — only one at a time, so the menu item is off. */
  distilling: boolean
  /** There is an earlier note, or a map to return to (drives Back). */
  canGoBack: boolean
  /** There is a later note after going back (drives Forward). */
  canGoForward: boolean
  /** The cursor is under a heading (drives Rename Heading). */
  hasHeading: boolean
}

/** A semantically-similar note (cosine over per-note embedding centroids). */
export interface TalkNeighbor {
  path: string
  name: string
  score: number
}

/** A rolling snapshot of main-process telemetry for the status-bar widget. */
export interface TelemetrySnapshot {
  /** Length of the rolling window in ms (e.g. 5 min). */
  windowMs: number
  /** Event-loop lag histogram + summary (ms). */
  lag: {
    /** Counts per octave bucket (<1, 1, 2, … 4096, ≥8192 ms). */
    buckets: number[]
    labels: string[]
    count: number
    max: number
    mean: number
    p99: number
    /** The slowest samples in the window, with wall-clock timestamps. */
    worst: { ms: number; at: number }[]
  }
  /** Whole-app CPU % samples over the window (oldest → newest). */
  cpu: number[]
  /** Whole-app working-set memory (MB) samples over the window. */
  ram: number[]
}

/** The vault's markdown files plus its directory paths (so empty dirs show). */
export interface VaultListing {
  files: MarkdownFile[]
  /** Vault-relative directory paths. */
  dirs: string[]
}

/** User settings, edited as TOML and applied live. */
export interface Settings {
  editor: {
    fontSize: number
    /** Autosave after you stop typing for this many ms. 0 = off (save with ⌘S). */
    autosaveDelayMs: number
    /** Also autosave when switching notes or closing the window. */
    autosaveOnSwitch: boolean
    /** View mode a note opens in: 'code' | 'live' | 'reading'. */
    defaultMode: 'code' | 'live' | 'reading'
  }
  theme: {
    /** Follow the OS light/dark appearance, choosing `dark`/`light` per mode. */
    followSystem: boolean
    /** Theme name used in OS dark mode (when followSystem). */
    dark: string
    /** Theme name used in OS light mode (when followSystem). */
    light: string
    /** Theme name used when followSystem is off. */
    name: string
  }
  /** "Talk to docs" — AI semantic search over the vault. Off by default; nothing
   *  loads until enabled (the model downloads on first enable). */
  talk: {
    enabled: boolean
    /** Minimum cosine similarity (0..1) for the map's ✨ "related" overlay and
     *  colour-by-meaning. Pairs below this are dropped, so sparse vaults don't
     *  flag unrelated notes. */
    relatedMinScore: number
    embed: {
      /** 'wasm' (lean, cross-platform, default) or 'native' (faster) runtime. */
      runtime: 'wasm' | 'native'
      /** Embedding model id (transformers.js repo, e.g. Xenova/multilingual-e5-base). */
      model: string
      /** Embedding CPU threads. 0 = auto (about half the cores, max 4). */
      threads: number
    }
    /** "Ask" chat provider. 'none' = search-only (no LLM). The API key is read
     *  from the env/settings in main and never sent to the renderer. */
    chat: {
      /** 'none' = search-only; 'ollama' = a local Ollama server (zero-config);
       *  'openai-compat' = any OpenAI-style endpoint (set baseUrl); 'anthropic' = Claude;
       *  'codex-cli' / 'claude-cli' = the user's installed OpenAI Codex or Claude
       *  Code CLI under their own sign-in (no API key); 'cli' = advanced — any
       *  user command that reads the prompt on stdin and prints the answer. */
      provider: 'none' | 'anthropic' | 'openai-compat' | 'ollama' | 'codex-cli' | 'claude-cli' | 'cli'
      /** Chat model id (e.g. claude-sonnet-4-6, llama3.2, or an OpenAI-compat name).
       *  Empty = the provider's own default. */
      model: string
      /** OpenAI-compatible base URL (Ollama, LM Studio, a gateway). Optional for
       *  'ollama' (defaults to the local server); required for 'openai-compat'. */
      baseUrl: string
      /** CLI backends: the executable — a full path, or a bare name resolved
       *  against PATH plus the usual install dirs. */
      command: string
      /** 'cli' only: arguments placed before the stdin-fed prompt. */
      args: string[]
      /** Tokens of prompt this model accepts. 0 = the provider family's own
       *  default. Distill sizes its reading steps from this. */
      contextTokens: number
    }
  }
  /** "Distill a document" — how much of a document one run reads, and how
   *  many model calls it may spend doing it. */
  distill: {
    /** Weight units of source text per reading step (see `weightOf`: a Latin
     *  character = 1, a CJK code point = 3). 0 = derived from the chat model's
     *  context budget, which is what almost everyone should leave it at. */
    windowSize: number
    /** Saved threshold for offering a per-book choice, and initial sample size. */
    maxCalls: number
    /** Opening preference for a themed book; both views remain available. */
    themeOverviewThreshold: number
  }
  /** Where Today keeps its notes, as a folder in the vault. */
  journal: {
    folder: string
  }
  /** Main-process telemetry (event-loop lag + CPU/RAM). Off by default; when on,
   *  a tiny status-bar widget appears. */
  telemetry: {
    enabled: boolean
  }
}

/** The extraction funnel for a distill run — surfaced, never silently capped. */
export interface DistillStats {
  chunks: number
  /** Reading steps the run planned — the document in consecutive windows, one
   *  model call each. */
  windows: number
  /** Model calls actually attempted, including any a provider rejected for
   *  length before its two halves were read — and, for a run that was resumed,
   *  the calls the earlier attempts made too. */
  calls: number
  /** How many times a rejected step was halved and read as two, so the text
   *  was still read in full. */
  splits: number
  extracted: number
  grounded: number
  /** Everything grounding dropped: the three `droppedByReason` counts summed. */
  dropped: number
  /** Why: `noEvidence` counts points the model backed with no quote at all;
   *  `notFound` and `ambiguous` count quotes that couldn't be found in the
   *  document, or that matched in more than one place (never guessed at). */
  droppedByReason: { noEvidence: number; notFound: number; ambiguous: number }
  /** Quotes found under a different passage than the model claimed, corrected
   *  to the passage that really holds them, and kept. */
  recovered: number
  merged: number
  notes: number
  /** Theme notes the run grouped its notes under — 0 when the run was too
   *  small to be worth grouping. */
  themes: number
  /** 1 when the run tried to group its notes and could not (the embedder never
   *  loaded, or the bridge went away), so the notes stayed flat; 0 otherwise.
   *  Grouping runs last and is presentation, so it never fails a run. */
  themesSkipped: number
  /** Steps the model never answered usably — counted, never hidden. */
  failedWindows: number
  /** Links between the run's notes, `source::` excluded — the map's edges. */
  edges: number
  /** Of those, how many still name a note the run did not write (a dead end
   *  in the map). Counted rather than hidden: a link is only redirected when
   *  the name clearly matches an emitted note, never guessed at. */
  ghostLinks: number
  /** Of those, how many were added because one note's text names another. */
  mentions: number
  /** Separate islands of notes in the run's map (a lower number means the run
   *  came out as one connected body of knowledge rather than loose piles). */
  components: number
  /** Share (0..1) of the document's text — BY WEIGHT, each passage counted
   *  once — for which extraction returned a usable result. */
  coverage: number
}

/** A document the user picked to distill. `id` is an opaque handle main maps
 *  back to the absolute path, so the renderer never names a path to run. */
export interface DistillDocument {
  id: string
  /** The document's file name, for display. */
  name: string
  /** Choices for a standalone text document, even if its first preview fails. */
  encodingOptions?: DistillEncodingOption[]
  /** Present for a snapshot of the open vault. */
  vaultNotes?: number
}

export interface DistillEncodingOption {
  name: string
  label: string
}

export interface DistillTextEncoding extends DistillEncodingOption {
  uncertain: boolean
  /** A short excerpt of the converted text the estimate uses. */
  preview: string
  options: DistillEncodingOption[]
}

export interface DistillRunResult {
  pdf?: PdfExtraction
  figures?: FigureRef[]
  figureCoverage?: FigureCoverage
  runId: string
  sourceName: string
  stats: DistillStats
  reading: DistillReadingOutcome
}

export type DistillReadingMode = 'full' | 'sample'

export interface DistillReadingEstimate {
  calls: number
  /** Share of the extracted text, weighted without counting overlap twice. */
  coverage: number
}

export interface DistillReadingOutcome {
  /** The exact PDF page numbers when the converter recorded them. */
  pdf?: PdfExtraction
  mode: DistillReadingMode | null
  plannedSteps: number | null
  plannedCoverage: number | null
  achievedCoverage: number | null
  failedSteps: number | null
  /** Number of PDF pages without usable extracted text, when measured. */
  missingTextPages: number | null
}

/** A staged run as shown in the "Distilled notes" list. */
export interface DistillRunInfo {
  id: string
  sourceKind?: 'vault'
  /** Reviewed portable title (the staging folder name can be ASCII-only). */
  title?: string
  /** Safe local document note showing the book and its figure gallery. */
  gallery?: string
  /** Emitted (concept) notes in the run — 0 means nothing survived grounding
   *  (or that the run never finished; see `unfinished`). */
  notes: number
  /** Whether the run has already been merged into the vault. */
  merged: boolean
  /** The run started but never finished — cancelled, or interrupted. What it
   *  had already extracted is kept, and Resume carries on from there. */
  unfinished: boolean
  /** The themes the run grouped its notes under, in map order. Absent (or
   *  empty) for a run too small to group, and for runs distilled before
   *  themes existed. */
  themes?: string[]
  /** What the run was asked to focus on, in the user's own words. Absent when
   *  no focus was given — which is every run made before a focus could be. */
  focus?: string
  reading?: DistillReadingOutcome
}

/** What a run will cost, worked out from the document before it starts. */
export type DistillVaultEvidence = {
  kind: 'note'
  path: string
  title: string
  text: string
  start: number
  end: number
} | {
  kind: 'snapshot'
  title: string
  text: string
  start: number
  end: number
}

export interface DistillEstimate {
  vault?: { notes: number; destination: string | null; fullNotes: number; sampleNotes: number }
  pdf?: PdfExtraction
  figures?: FigureRef[]
  figureCoverage?: FigureCoverage
  encoding?: DistillTextEncoding
  /** Opaque ID of the exact converted text prepared by main. */
  preparedId?: string
  /** Passages the document splits into. */
  chunks: number
  /** Reading steps the run will take — one model call each. */
  calls: number
  /** Share (0..1) of the document's text, by weight, the model will be shown. */
  coverage: number
  /** Steps needed to read the whole document. */
  totalWindows: number
  /** The user's call budget (`[distill] maxCalls`) this was measured against. */
  maxCalls: number
  requiresChoice: boolean
  full: DistillReadingEstimate
  sample: DistillReadingEstimate
}

export interface DistillProgress {
  phase: 'starting' | 'chunking' | 'extracting' | 'finalizing' | 'themes' | 'done'
  done: number
  total: number
}

/** What a merge would do with one staged note (see main/distill/mergePlan.ts). */
export interface DistillMergePlanEntry {
  /** The staged note's own name. */
  name: string
  /** `new` — the vault has no note of that name. `identical` — it has one with
   *  exactly these bytes, so the merge skips it. `collides` — it has a
   *  DIFFERENT note of that name, so this one is saved beside it under
   *  `targetName` and you are asked whether they are really the same thing. */
  action: 'new' | 'identical' | 'collides'
  /** The name it will be written under (`name` unless it collides). */
  targetName: string
  /** On a `new` entry: a note you already have that looks like the same idea
   *  under another name (found by meaning; only when Talk to docs is on).
   *  Tick it and the merge writes `same_as::`, as for a name clash. */
  sameAsCandidate?: string
}

/** What merging a run would do, worked out before anything is written. */
export interface DistillMergePlan {
  /** The document's short title — the disambiguator in a collision's new name. */
  sourceTitle: string
  entries: DistillMergePlanEntry[]
}

/** Outcome of merging a run into the vault (reversible). */
export interface DistillMergeResult {
  /** Vault-relative folder the notes were written into. */
  folder: string
  count: number
  /** Notes the vault already held byte-for-byte, so nothing was written for
   *  them. Absent in results from before the merge plan existed. */
  skipped?: number
}

/** Outcome of undoing a merge. Notes you edited after merging are moved to the
 *  Trash rather than deleted, so an undo can never destroy your work. */
export interface DistillUnmergeResult {
  /** Untouched notes, deleted outright. */
  removed: number
  /** Edited (or unverifiable) notes, moved to the system Trash. */
  trashed: number
}

/** Whether a run has been merged into the vault, for the UI's Merge/Undo state. */
export interface DistillMergeStatus {
  merged: boolean
  folder?: string
  count?: number
  /** The merged document's own note, unless it moved since. */
  document?: string
}

/** An older note worth reading again. */
export interface RevisitNote {
  path: string
  title: string
  /** Its first lines. */
  preview: string
  /** The text it was read from. An answer goes only into the same text. */
  stamp: string
  /** Its day has come. The others are suggestions. */
  due: boolean
  why: string
}

/** What a rename would do to links, for the question asked before it. */
export interface RenamePlan {
  links: number
  notes: number
  /** Links no text can point at the new name, e.g. because it contains `#`. */
  broken: number
}

export interface RenameResult {
  path: string
  /** Notes whose links were not updated, as paths inside the vault. */
  skipped: string[]
  /** As in the plan, counted again when the rename ran. */
  broken: number
}

/** The same question for a new heading. */
export interface HeadingRenamePlan extends RenamePlan {
  /** Links that will open another heading with the same words. */
  wrong: number
  /** Another heading in the note has the same words. */
  twin: boolean
}

export type HeadingRenameResult = Omit<RenameResult, 'path'> & Pick<HeadingRenamePlan, 'wrong'>

/** A checked write can report the current disk version for an overwrite decision. */
export type SaveFileResult = { status: 'saved' } | { status: 'conflict'; content: string | null }

/** Where a map's picture will go. The window holds the token; main holds the path. */
export interface PictureTarget {
  token: string
  format: 'svg' | 'png'
}
