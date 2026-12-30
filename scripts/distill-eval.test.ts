/**
 * The distill eval harness — `npm run eval:distill`
 * (`vitest run --config vitest.eval.config.ts`, a separate suite from the
 * default `npm test`; see vitest.eval.config.ts for why).
 *
 * Runs the real `distill()` pipeline (`src/main/distill/run.ts`) over three
 * fixtures under `e2e/fixtures/distill/` — a multi-chapter English book, a
 * generated ~20-page PDF with header/footer/hyphenation defects, and a
 * Russian short story — against their hand-curated `golden.json`, and prints
 * one markdown metrics table (see `src/main/distill/eval/metrics.ts`).
 *
 * By default both the embedder and the chat model are deterministic stubs
 * (`src/main/distill/eval/stubs.ts`) — no network, no key, no renderer WASM
 * bridge (which doesn't exist in this headless Node run anyway, hence the
 * embedder is *always* the stub, provider or not). Set `DISTILL_EVAL_PROVIDER`
 * to swap in a real chat model instead — see the header comment on
 * `buildChat` below for the env vars and an example.
 *
 * This test only asserts *sanity* (every metric finite, rates in [0,1]) —
 * never a fixed target — so it stays green as the pipeline changes across
 * the later phases in docs/distill-documents.md. The numbers themselves,
 * committed to `docs/distill-documents.md`'s baseline section and written
 * fresh to `scripts/out/distill-eval.md` (gitignored) on every run, are what
 * those phases compare against.
 *
 * Every run also saves what it scored — each fixture's emitted notes and
 * stats — to `scripts/out/run-<provider>-<fixture>.json`. The same command
 * with `DISTILL_EVAL_REPLAY=1` re-scores those instead of running the
 * pipeline, so a metric can be redefined and re-read against a real model's
 * output without paying for the model again (a real-provider run is ~25
 * minutes).
 *
 * `DISTILL_EVAL_FIXTURES=short` runs only the fixtures it names, separated by
 * commas. `short` runs only when named: two excerpts, about one extraction
 * call, and the six target ideas of the hand trial in docs/quality-trials.md.
 *
 * `DISTILL_EVAL_JUDGE_PROVIDER` adds a judge: a second model that checks the
 * notes against the source (`src/main/distill/eval/judge.ts`). It takes the
 * same settings as the writer under `DISTILL_EVAL_JUDGE_*`. Its raw answer is
 * kept in the saved run, so a replay reads it back and makes no call.
 */

import { describe, it, expect } from 'vitest'
import { existsSync, readFileSync, readdirSync, mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import { convertDocument } from '../src/main/distill/convert'
import { distill, type DistillSource, type DistillDeps } from '../src/main/distill/run'
import { hashEmbedder, heuristicChat } from '../src/main/distill/eval/stubs'
import {
  computeMetrics,
  type GoldenSet,
  type EvalMetrics,
  type EvalDistillResult
} from '../src/main/distill/eval/metrics'
import {
  formatJudgement,
  judgePrompt,
  judgeSheet,
  readJudgement,
  tally,
  type Judgement,
  type JudgeSheet
} from '../src/main/distill/eval/judge'
import { makeChatModel } from '../src/main/rag/chat'
import type { ChatModel, ProviderConfig, ProviderKind } from '../src/main/rag/provider'

const FIXTURES_DIR = join(__dirname, '..', 'e2e', 'fixtures', 'distill')
const OUT_DIR = join(__dirname, 'out')
const OUT_FILE = join(OUT_DIR, 'distill-eval.md')

// --- Fixture loading -------------------------------------------------------

interface FixtureSpec {
  /** Matches a top-level key in golden.json, if the fixture has golden concepts. */
  key: string
  load(): Promise<DistillSource>
  /** What the reading is for, passed to the run as its focus. */
  focus?: string
  /** Ideas good notes on this text should state. Only the judge reads them. */
  ideas?: string[]
  /** Runs only when `DISTILL_EVAL_FIXTURES` names it. */
  onRequest?: boolean
}

/** Lines `from`–`to` (1-based, inclusive) of one essay. */
function essayLines(file: string, from: number, to: number): string {
  const lines = readFileSync(join(FIXTURES_DIR, 'book-en', file), 'utf8').split('\n')
  return lines.slice(from - 1, to).join('\n').trim()
}

const FIXTURES: FixtureSpec[] = [
  {
    key: 'book-en',
    // Seven Federalist Papers essays, one book: concatenate in filename
    // order (each already carries its own `# Federalist No. N: …` heading).
    load: async () => {
      const dir = join(FIXTURES_DIR, 'book-en')
      const files = readdirSync(dir)
        .filter((f) => f.endsWith('.md'))
        .sort()
      const text = files.map((f) => readFileSync(join(dir, f), 'utf8').trim()).join('\n\n')
      return { file: 'book-en.md', text }
    }
  },
  {
    key: 'paper.pdf',
    // Through the real converter — pdf.js text extraction with page headings,
    // then the `cleanPdf` pass (de-hyphenation, running header/footer removal,
    // paragraph reconstruction) exactly as a real run gets it.
    load: async () => ({ file: 'paper.pdf', text: await convertDocument(join(FIXTURES_DIR, 'paper.pdf')) })
  },
  {
    key: 'chapter-ru.md',
    load: async () => ({
      file: 'chapter-ru.md',
      text: await convertDocument(join(FIXTURES_DIR, 'chapter-ru.md'))
    })
  },
  {
    key: 'short',
    onRequest: true,
    // The excerpts, focus and target ideas of the hand trial in
    // docs/quality-trials.md, so a result can be set beside its table.
    load: async () => ({
      file: 'federalist-excerpts.md',
      text: [
        essayLines('federalist-10.md', 44, 87),
        essayLines('federalist-47.md', 81, 101)
      ].join('\n\n')
    }),
    focus: 'claims, qualifications and relationships',
    ideas: [
      'A faction is a number of citizens, a majority or a minority, united by a common passion or interest that is adverse to the rights of other citizens or to the interests of the community.',
      'There are two ways to cure the mischiefs of faction: remove its causes or control its effects.',
      'Liberty is a condition of faction: faction cannot exist without it.',
      "People's unequal faculties for acquiring property lead to different degrees and kinds of property, and so to different interests and parties.",
      'Separation of powers is broken when one department holds the whole power of another. Partial agency in, or control over, the acts of another department does not break it.',
      'The constitution Montesquieu examined gives examples: the executive magistrate cannot make laws but can veto them, and cannot administer justice but appoints those who do.'
    ]
  }
]

/** The fixtures `DISTILL_EVAL_FIXTURES` names, or the default three. */
function chosenFixtures(): FixtureSpec[] {
  const names = (process.env.DISTILL_EVAL_FIXTURES ?? '').split(',').map((n) => n.trim()).filter(Boolean)
  const unknown = names.filter((n) => !FIXTURES.some((f) => f.key === n))
  if (unknown.length)
    throw new Error(
      `DISTILL_EVAL_FIXTURES: no fixture named ${unknown.join(', ')} — use ${FIXTURES.map((f) => f.key).join(', ')}`
    )
  return FIXTURES.filter((f) => (names.length ? names.includes(f.key) : !f.onRequest))
}

function loadGolden(): Record<string, GoldenSet> {
  return JSON.parse(readFileSync(join(FIXTURES_DIR, 'golden.json'), 'utf8')) as Record<string, GoldenSet>
}

// --- Chat model: stub by default, a real provider via env ------------------

/** Who wrote or judged a run, kept in the saved run for the report. */
interface ModelInfo {
  provider: string
  /** As asked for. Absent = the provider's own default. */
  model?: string
  /** The model ID the backend said it used, where it says so. */
  reported?: string
}

/**
 * A chat model from the environment, or null when `<prefix>PROVIDER` is unset.
 * `DISTILL_EVAL_` configures the writer and `DISTILL_EVAL_JUDGE_` the judge.
 * `PROVIDER` is one of `ProviderKind` — `anthropic`, `openai-compat`, `ollama`,
 * `codex-cli`, `claude-cli`, `cli` — and goes through `makeChatModel`,
 * configured the same way `src/main/settings.ts`'s `chatProviderConfig()`
 * configures "Ask": `MODEL` / `BASE_URL` / `COMMAND` under the same prefix,
 * plus `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` for the HTTP providers (CLI
 * providers authenticate via the CLI's own sign-in, no key). `NODEBOOK_E2E`
 * is unset first — `makeChatModel` forces the network-free stub when it's
 * set, which would silently defeat a real-provider run.
 *
 * Example: `DISTILL_EVAL_PROVIDER=anthropic DISTILL_EVAL_MODEL=claude-sonnet-4-6
 * ANTHROPIC_API_KEY=sk-... npm run eval:distill`.
 */
function modelFromEnv(
  prefix: 'DISTILL_EVAL_' | 'DISTILL_EVAL_JUDGE_',
  extra: Partial<ProviderConfig> = {}
): { chat: ChatModel; info: ModelInfo } | null {
  const env = (name: string): string | undefined => process.env[prefix + name] || undefined
  const kind = env('PROVIDER')
  if (!kind) return null

  delete process.env.NODEBOOK_E2E

  const isCli = kind === 'codex-cli' || kind === 'claude-cli' || kind === 'cli'
  const apiKey = isCli
    ? undefined
    : kind === 'anthropic'
      ? process.env.ANTHROPIC_API_KEY
      : process.env.OPENAI_API_KEY

  const info: ModelInfo = { provider: kind, model: env('MODEL') }
  const chat = makeChatModel({
    kind: kind as ProviderKind,
    model: info.model,
    baseUrl: env('BASE_URL'),
    command: env('COMMAND'),
    apiKey,
    onModel: (model) => {
      info.reported = model
    },
    ...extra
  })
  return { chat, info }
}

// --- Saved runs: re-score without re-running -----------------------------

/** Where a fixture's last run under this provider is kept — the slice the
 *  metrics read (`notes` + `stats`), keyed by provider so a stub run never
 *  overwrites a paid one. */
function runFile(key: string): string {
  return join(OUT_DIR, `run-${process.env.DISTILL_EVAL_PROVIDER || 'stub'}-${key}.json`)
}

interface SavedRun extends EvalDistillResult {
  /** Absent on a stub run and on runs saved before this was recorded. */
  writer?: ModelInfo
  /** The judge's raw answer and the list it answers. It lives in the run's own
   *  file, so a new run can never be scored with an old run's answer. */
  judge?: ModelInfo & { asked: JudgeSheet; answer: string }
}

function saveRun(key: string, run: SavedRun): void {
  mkdirSync(OUT_DIR, { recursive: true })
  writeFileSync(runFile(key), JSON.stringify(run, null, 2), 'utf8')
}

function loadRun(key: string): SavedRun {
  const path = runFile(key)
  if (!existsSync(path))
    throw new Error(`DISTILL_EVAL_REPLAY: no saved run at ${path} — run the same command once without it first`)
  return JSON.parse(readFileSync(path, 'utf8')) as SavedRun
}

// --- The judge -----------------------------------------------------------

/** Ask the judge about one run. Returns the error when the call itself failed,
 *  so the notes and the other fixtures are still reported. */
async function askJudge(
  judge: { chat: ChatModel; info: ModelInfo },
  source: string,
  run: SavedRun,
  asked: JudgeSheet
): Promise<string | null> {
  const { system, user } = judgePrompt(source, run.notes, asked)
  try {
    let answer = ''
    for await (const token of judge.chat.chat({ system, messages: [{ role: 'user', content: user }] }))
      answer += token
    run.judge = { ...judge.info, asked, answer }
    return null
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
}

/** A replay makes no call, so a judge named in the environment must be the one
 *  whose answer was saved. */
function checkSavedJudge(key: string, run: SavedRun): void {
  const provider = process.env.DISTILL_EVAL_JUDGE_PROVIDER
  const model = process.env.DISTILL_EVAL_JUDGE_MODEL
  if (!provider) return
  if (run.judge?.provider !== provider || (model && run.judge.model !== model))
    throw new Error(
      `DISTILL_EVAL_REPLAY: the saved run of ${key} holds ${run.judge ? `an answer from ${modelName(run.judge)}` : 'no judge answer'}. ` +
        'Leave the judge settings out to replay what is saved, or run again without DISTILL_EVAL_REPLAY'
    )
}

// --- Reporting ---------------------------------------------------------

interface Row {
  fixture: string
  metrics: EvalMetrics
  writer?: ModelInfo
  judge?: ModelInfo
  judgement?: Judgement
}

function modelName({ provider, model, reported }: ModelInfo): string {
  const asked = `${provider}, ${model ?? 'default model'}`
  return reported && reported !== model ? `${asked} (${reported})` : asked
}

/** What was run and what the judge found, as counts. */
function formatRuns(rows: Row[]): string {
  const cells = rows.map(({ fixture, writer, judge, judgement }) => {
    const who = [fixture, writer ? modelName(writer) : 'offline stub', judge ? modelName(judge) : 'none']
    if (!judgement) return [...who, '—', '—', '—', '—']
    const ideas = tally(judgement.ideas)
    const links = tally(judgement.links)
    const count = (n: number, of: number): string => (of ? `${n}/${of}` : '—')
    return [
      ...who,
      count(ideas.yes, ideas.judged),
      count(links.yes, links.judged),
      count(ideas.judged + links.judged, ideas.asked + links.asked),
      String(ideas.notShown + links.notShown)
    ]
  })
  const header = [
    'fixture',
    'notes written by',
    'judge',
    'ideas present',
    'links supported',
    'items judged',
    '"yes" without proof'
  ]
  return [header, header.map(() => '---'), ...cells].map((c) => `| ${c.join(' | ')} |`).join('\n') + '\n'
}

const COLUMNS = [
  'yieldPer10k',
  'coverage',
  'dropped',
  'failedWindows',
  'merged',
  'edgesPerNote',
  'ghostLinkRate',
  'components',
  'duplicateTitleRate',
  'conceptRecall',
  'edgePrecision',
  'edgesJudged',
  'edgeRecall'
] as const

function formatTable(rows: { fixture: string; metrics: EvalMetrics }[]): string {
  const header = `| fixture | ${COLUMNS.join(' | ')} |`
  const sep = `| --- | ${COLUMNS.map(() => '---').join(' | ')} |`
  const body = rows.map(({ fixture, metrics }) => {
    const cells = COLUMNS.map((c) => {
      const v = metrics[c]
      return typeof v === 'number' ? v.toFixed(2) : '—'
    })
    return `| ${fixture} | ${cells.join(' | ')} |`
  })
  return [header, sep, ...body].join('\n') + '\n'
}

// --- The eval itself -----------------------------------------------------

const usesRealModel = Boolean(process.env.DISTILL_EVAL_PROVIDER || process.env.DISTILL_EVAL_JUDGE_PROVIDER)

describe('distill eval', () => {
  // A full run with a real provider takes about 25 minutes.
  it('runs the pipeline over every fixture and reports metrics', { timeout: usesRealModel ? 3_600_000 : undefined }, async () => {
    const fixtures = chosenFixtures()
    const golden = loadGolden()
    const replay = Boolean(process.env.DISTILL_EVAL_REPLAY)
    const writer = replay ? null : modelFromEnv('DISTILL_EVAL_')
    // `vaultInput` runs a CLI judge without tools or the user's own settings,
    // so it sees the prompt and nothing else, such as the name of the writer.
    const judge = replay ? null : modelFromEnv('DISTILL_EVAL_JUDGE_', { vaultInput: true })
    // The embedder is always the stub: there is no renderer WASM bridge in a
    // headless Node vitest run, real-provider chat or not.
    const deps: DistillDeps = { embedder: hashEmbedder(), chat: writer?.chat ?? heuristicChat() }
    // A judge that is signed out should be found before the writer is paid.
    await judge?.chat.probe?.()
    const rows: Row[] = []
    const judgeErrors: string[] = []

    for (const fx of fixtures) {
      const source = await fx.load()
      let run: SavedRun
      let asked: JudgeSheet | undefined
      if (replay) {
        run = loadRun(fx.key)
        checkSavedJudge(fx.key, run)
        asked = run.judge?.asked
      } else {
        const { notes, stats } = await distill(source, deps, { focus: fx.focus })
        run = { notes, stats, writer: writer?.info }
        saveRun(fx.key, run)
        if (judge) {
          asked = judgeSheet(run.notes, fx.ideas ?? [])
          const error = await askJudge(judge, source.text, run, asked)
          if (error) judgeErrors.push(`${fx.key}: ${error}`)
          else saveRun(fx.key, run)
        }
      }
      const metrics = computeMetrics(source.text, run, golden[fx.key])
      rows.push({
        fixture: fx.key,
        metrics,
        writer: run.writer,
        judge: run.judge ?? (asked && judge?.info),
        judgement: asked && readJudgement(run.judge?.answer ?? '', source.text, asked)
      })

      for (const [k, v] of Object.entries(metrics)) {
        expect(Number.isFinite(v), `${fx.key}.${k} should be a finite number`).toBe(true)
      }
      expect(metrics.coverage, `${fx.key}.coverage`).toBeGreaterThanOrEqual(0)
      expect(metrics.coverage, `${fx.key}.coverage`).toBeLessThanOrEqual(1)
      for (const rate of ['conceptRecall', 'edgePrecision', 'edgeRecall'] as const) {
        const v = metrics[rate]
        if (v === undefined) continue
        expect(v, `${fx.key}.${rate}`).toBeGreaterThanOrEqual(0)
        expect(v, `${fx.key}.${rate}`).toBeLessThanOrEqual(1)
      }
    }

    // The plain offline run keeps its one table, which is what the baselines
    // in docs/distill-documents.md were read from.
    const plain = !process.env.DISTILL_EVAL_FIXTURES && rows.every((r) => !r.writer && !r.judge)
    const report = [
      ...(plain ? [] : [formatRuns(rows)]),
      formatTable(rows),
      ...judgeErrors.map((e) => `The judge call failed. ${e}\n`),
      ...rows.flatMap((r) => (r.judgement ? [formatJudgement(r.fixture, r.judgement)] : []))
    ].join('\n')
    console.log(`\n${report}`)
    mkdirSync(OUT_DIR, { recursive: true })
    writeFileSync(OUT_FILE, report, 'utf8')
    if (judgeErrors.length) throw new Error(`The judge call failed. ${judgeErrors.join('; ')}`)
  })
})
