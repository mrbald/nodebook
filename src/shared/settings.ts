import { parse, stringify } from 'smol-toml'
import { DEFAULT_EMBED_MODEL, DEFAULT_THEME_OVERVIEW_THRESHOLD, type Settings } from './types'

/**
 * What the text of `settings.toml` means, and how to change one value in it.
 * Pure, so the settings form reads the text the way the main process does.
 * Unknown keys are ignored; missing or malformed values fall back to defaults,
 * so a broken file never crashes the app — it just reverts a value.
 */

/** Embed-model defaults this app shipped with in the past. A settings file
 *  whose model still equals one of these was never customized by the user
 *  (the value was written verbatim from DEFAULT_TOML at first run), so
 *  `migrateEmbedModel` may upgrade it to the current default in place. */
const LEGACY_EMBED_MODELS = ['Xenova/bge-small-en-v1.5']

export const DEFAULTS: Settings = {
  editor: { fontSize: 15, autosaveDelayMs: 0, autosaveOnSwitch: true, defaultMode: 'live' },
  theme: { followSystem: true, dark: 'dark', light: 'light', name: 'dark' },
  talk: {
    enabled: false,
    relatedMinScore: 0.5,
    embed: { runtime: 'wasm', model: DEFAULT_EMBED_MODEL, threads: 0 },
    chat: { provider: 'none', model: '', baseUrl: '', command: '', args: [], contextTokens: 0 }
  },
  distill: { windowSize: 0, maxCalls: 120, themeOverviewThreshold: DEFAULT_THEME_OVERVIEW_THRESHOLD },
  journal: { folder: 'Journal' },
  telemetry: { enabled: false }
}

const MODES = ['code', 'live', 'reading'] as const
const RUNTIMES = ['wasm', 'native'] as const
const CHAT_PROVIDERS = [
  'none',
  'anthropic',
  'openai-compat',
  'ollama',
  'codex-cli',
  'claude-cli',
  'cli'
] as const

export const DEFAULT_TOML = `# Nodebook settings — every option with its default. Edit and save; changes
# apply live (⌘S to save now). "Reveal defaults" shows this reference next to
# your settings; "Reset to defaults" overwrites your file with it.

[editor]
# Editor font size, in pixels.
fontSize = 15
# Autosave after you stop typing for this many ms. 0 = off (save with ⌘S).
autosaveDelayMs = 0
# Also autosave when you switch notes or close the window.
autosaveOnSwitch = true
# View mode a note opens in: "code" (raw + highlight), "live" (hybrid), or
# "reading" (styled, read-only).
defaultMode = "live"

[theme]
# Themes color the whole app and the editor together.
# Available: dark, light, one-dark, dracula, nord, solarized-light

# Follow the OS light/dark appearance. When on, "dark" and "light" pick the
# theme for each mode; when off, "name" is always used.
followSystem = true
dark = "dark"
light = "light"
name = "dark"

[talk]
# "Talk to docs" — AI semantic search over your notes. Off by default and fully
# local: when enabled, an embedding model downloads once (~285 MB) and your notes
# are indexed on-device — they never leave your machine. Nothing loads until
# enabled.
enabled = false
# How alike two notes must be (0..1) for the map's ✨ "related" overlay and
# "colour by meaning" to connect them. Higher = stricter (fewer, surer hints);
# lower = more suggestions. Raise it if a small vault flags unrelated notes.
relatedMinScore = 0.5

[talk.embed]
# Embedding runtime: "wasm" (lean, cross-platform, no native binary) or
# "native" (faster, larger). WASM runs in a background worker.
runtime = "wasm"
# Embedding model (a transformers.js repo). Downloaded on first enable. The
# default understands ~100 languages (search in one language, find notes in
# another). Changing it re-indexes automatically. Lighter options:
# "Xenova/multilingual-e5-small" (~115 MB, still multilingual) or
# "Xenova/bge-small-en-v1.5" (~34 MB, English-only).
model = "${DEFAULT_EMBED_MODEL}"
# CPU threads for embedding. 0 = auto: about half the cores, at most 4 — fast
# indexing without starving the app while you type. Raise it to speed up a big
# first index; it never uses more than you set.
threads = 0

[talk.chat]
# Ask and text distillation use this provider. Ask sends matching passages.
# Distill vault shows the reading scope and destination before it starts.
# "none" = search-only (no LLM, fully local).
# "ollama" = a local model via Ollama (free, private, no key — install Ollama,
# run e.g. "ollama pull llama3.2", then set model below).
# "anthropic" = Claude (cloud, needs an API key).
# "openai-compat" = any OpenAI-style endpoint (set baseUrl), e.g. LM Studio or
# a remote/gateway.
# "codex-cli" = run Codex CLI. Use "codex login" to sign in with ChatGPT.
# "claude-cli" = run Claude Code. Use "claude auth login" for your Claude account.
# Both use the CLI's credentials. Subscription sign-in needs no API key here.
# "cli" (advanced) = any command that reads the question on stdin and prints
# the answer on stdout.
provider = "none"
# Leave model empty to let Codex or Claude Code choose for that run, or set
# a model your account can use. Claude Code also accepts aliases like "sonnet".
# Clear an old model and command when switching CLIs.
# For ollama or openai-compat, enter the model ID used by your server.
# The anthropic API has a default model if you leave this empty.
model = ""
# Base URL for "openai-compat". Optional for "ollama" (defaults to the local
# server, http://localhost:11434/v1) — set it only for a non-default host/port.
baseUrl = ""
# API key: prefer the ANTHROPIC_API_KEY / OPENAI_API_KEY environment variable.
# You may instead set it here, but it is stored in plain text — env is safer.
# apiKey = ""
# CLI providers only: the program to run. Empty resolves the default name
# ("codex" for "codex-cli", "claude" for "claude-cli") against PATH plus the
# usual install dirs — set a full path here if it's not found.
command = ""
# "cli" provider only: arguments placed before the prompt (which is written to
# the command's stdin), e.g. args = ["-p"].
args = []
# How many tokens of prompt this model accepts. 0 = a safe default for the
# provider (smaller for "ollama", since local models usually have small
# windows). Distilling reads a document in steps sized from this, so raising it
# on a big-context model means fewer, longer steps — and a cheaper run.
contextTokens = 0

[distill]
# "Distill a document" reads the whole document, in steps.
# How much text goes into one step. 0 = work it out from the chat model's
# context above, which is almost always what you want. Set a number only to
# force smaller or larger steps (counted like contextTokens × 3).
windowSize = 0
# Read the whole document up to this many planned reading steps. For a longer
# document, choose full reading or an evenly spaced sample. You can change the
# sample size for one reading. Retries and theme naming can add model calls.
maxCalls = 120
# For distilled notes with usable themes, open Themes above this many content notes.
# Use 0 to start on Themes for every eligible set of distilled notes. Switch views in Standalone.
themeOverviewThreshold = ${DEFAULT_THEME_OVERVIEW_THRESHOLD}

[journal]
# The folder in your vault for the notes that "Today" makes. It can be inside
# another folder, as in "Notes/Journal". Pages you already have stay where they are.
folder = "Journal"

[telemetry]
# Show a tiny status-bar widget with event-loop lag (a log-bucketed histogram),
# plus rolling CPU and memory — "measure everything". Off by default.
enabled = false
`

/** Pure: the TOML syntax error in `raw`, as a short human-readable message
 *  (smol-toml includes the line/column), or null when the text parses. Used to
 *  tell the user their edit broke the file instead of silently falling back. */
export function settingsSyntaxError(raw: string): string | null {
  try {
    parse(raw)
    return null
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    return msg.split('\n')[0] || 'invalid TOML'
  }
}

/** Pure: TOML text → validated Settings, defaults filling any gap. */
export function parseSettings(raw: string): Settings {
  let data: Record<string, unknown>
  try {
    data = parse(raw) as Record<string, unknown>
  } catch {
    return structuredClone(DEFAULTS)
  }
  const editor = (data.editor ?? {}) as Record<string, unknown>
  const theme = (data.theme ?? {}) as Record<string, unknown>
  const talk = (data.talk ?? {}) as Record<string, unknown>
  const embed = (talk.embed ?? {}) as Record<string, unknown>
  const chat = (talk.chat ?? {}) as Record<string, unknown>
  const distill = (data.distill ?? {}) as Record<string, unknown>
  const journal = (data.journal ?? {}) as Record<string, unknown>
  const telemetry = (data.telemetry ?? {}) as Record<string, unknown>
  const runtime = RUNTIMES.includes(embed.runtime as (typeof RUNTIMES)[number])
    ? (embed.runtime as (typeof RUNTIMES)[number])
    : DEFAULTS.talk.embed.runtime
  const chatProvider = CHAT_PROVIDERS.includes(chat.provider as (typeof CHAT_PROVIDERS)[number])
    ? (chat.provider as (typeof CHAT_PROVIDERS)[number])
    : DEFAULTS.talk.chat.provider
  // `Number` throws on a table, and reads a list or a date as something odd.
  const number = (v: unknown): number => (typeof v === 'number' || typeof v === 'string' ? Number(v) : NaN)
  const fontSize = number(editor.fontSize)
  const delay = number(editor.autosaveDelayMs)
  const minScore = number(talk.relatedMinScore)
  const mode = MODES.includes(editor.defaultMode as (typeof MODES)[number])
    ? (editor.defaultMode as (typeof MODES)[number])
    : DEFAULTS.editor.defaultMode
  // Theme names pass through as any non-empty string; the renderer resolves
  // unknown names to the default, so main needn't know the theme registry.
  const str = (v: unknown, fallback: string): string =>
    typeof v === 'string' && v ? v : fallback
  // Budgets are whole non-negative counts; anything else reverts to the
  // default rather than sending a fractional or negative budget to the planner.
  const count = (v: unknown, fallback: number): number =>
    Number.isInteger(v) && (v as number) >= 0 ? (v as number) : fallback
  return {
    editor: {
      fontSize: Number.isFinite(fontSize) ? fontSize : DEFAULTS.editor.fontSize,
      autosaveDelayMs:
        Number.isFinite(delay) && delay >= 0 ? delay : DEFAULTS.editor.autosaveDelayMs,
      autosaveOnSwitch:
        typeof editor.autosaveOnSwitch === 'boolean'
          ? editor.autosaveOnSwitch
          : DEFAULTS.editor.autosaveOnSwitch,
      defaultMode: mode
    },
    theme: {
      followSystem:
        typeof theme.followSystem === 'boolean'
          ? theme.followSystem
          : DEFAULTS.theme.followSystem,
      dark: str(theme.dark, DEFAULTS.theme.dark),
      light: str(theme.light, DEFAULTS.theme.light),
      name: str(theme.name, DEFAULTS.theme.name)
    },
    talk: {
      enabled: typeof talk.enabled === 'boolean' ? talk.enabled : DEFAULTS.talk.enabled,
      relatedMinScore:
        minScore >= 0 && minScore <= 1 ? minScore : DEFAULTS.talk.relatedMinScore,
      embed: {
        runtime,
        model: str(embed.model, DEFAULTS.talk.embed.model),
        threads:
          Number.isInteger(embed.threads) && (embed.threads as number) >= 0
            ? (embed.threads as number)
            : DEFAULTS.talk.embed.threads
      },
      chat: {
        provider: chatProvider,
        model: str(chat.model, DEFAULTS.talk.chat.model),
        baseUrl: str(chat.baseUrl, DEFAULTS.talk.chat.baseUrl),
        command: str(chat.command, DEFAULTS.talk.chat.command),
        args: Array.isArray(chat.args) ? chat.args.filter((x): x is string => typeof x === 'string') : [],
        contextTokens: count(chat.contextTokens, DEFAULTS.talk.chat.contextTokens)
      }
    },
    distill: {
      windowSize: count(distill.windowSize, DEFAULTS.distill.windowSize),
      // 0 calls would read nothing at all; the planner clamps it, and so does this.
      maxCalls: Math.max(1, count(distill.maxCalls, DEFAULTS.distill.maxCalls)),
      themeOverviewThreshold: count(distill.themeOverviewThreshold, DEFAULT_THEME_OVERVIEW_THRESHOLD)
    },
    journal: { folder: str(journal.folder, DEFAULTS.journal.folder) },
    telemetry: {
      enabled:
        typeof telemetry.enabled === 'boolean'
          ? telemetry.enabled
          : DEFAULTS.telemetry.enabled
    }
  }
}

/**
 * Pure: upgrade `[talk.embed] model` to the current default iff it still holds
 * an old shipped default (i.e. the user never customized it — the literal was
 * written from DEFAULT_TOML at first run). Anything else, including a custom
 * value or a missing key, is left byte-for-byte untouched. Returns the
 * rewritten TOML, or null when nothing needs to change. Matching on key AND
 * exact legacy value keeps it unambiguous even though `[talk.chat]` also has a
 * `model` key. The store then re-indexes on its own: the model id recorded in
 * talk_meta no longer matches, which resets embeddings on the next enable.
 *
 * Applied exactly ONCE per install, at startup, guarded by a marker file (see
 * applySettingsMigrations in main/index.ts) — a bare value-match re-run on
 * every read would make it impossible to ever deliberately choose the legacy
 * model again (it is still documented as the lighter English-only option).
 */
export function migrateEmbedModel(raw: string): string | null {
  for (const legacy of LEGACY_EMBED_MODELS) {
    const esc = legacy.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
    const re = new RegExp(`^(\\s*model\\s*=\\s*")${esc}("\\s*(?:#.*)?)$`, 'm')
    if (re.test(raw)) return raw.replace(re, `$1${DEFAULT_EMBED_MODEL}$2`)
  }
  return null
}

type Table = Record<string, unknown>

const isTable = (value: unknown): value is Table =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Date)

function same(a: unknown, b: unknown): boolean {
  if (a instanceof Date && b instanceof Date) return a.toISOString() === b.toISOString()
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, i) => same(item, b[i]))
  if (!isTable(a) || !isTable(b)) return Object.is(a, b)
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && same(a[key], b[key]))
}

/** A text, or a number, true or false, that ends on the line it starts on. */
const ONE_LINE_VALUE = /^(?:"(?:[^"\\]|\\.)*"|'[^']*'|[^\s#"'[\]{},]+)(?=[ \t]*(?:#|$))/

/** The text with one value replaced, or with the key or its table added. It finds
 *  the place by lines, so it can be wrong: `setSetting` checks what it returns. */
function replaceValue(raw: string, table: string, key: string, value: string): string | null {
  const eol = /\r?\n/.exec(raw)?.[0] ?? '\n'
  let here = ''
  let headerEnd = -1
  let at = 0
  for (const full of raw.split('\n')) {
    const line = full.replace(/\r$/, '')
    const header = /^[ \t]*\[([^[\]]+)\][ \t]*(?:#|$)/.exec(line)
    if (header) {
      here = header[1].split('.').map((part) => part.trim()).join('.')
      if (here === table) headerEnd = at + line.length
    } else if (/^[ \t]*\[/.test(line)) {
      here = ''
    } else if (here === table) {
      const start = /^[ \t]*([\w-]+)[ \t]*=[ \t]*/.exec(line)
      if (start?.[1] === key) {
        const old = ONE_LINE_VALUE.exec(line.slice(start[0].length))
        const from = at + start[0].length
        return old && raw.slice(0, from) + value + raw.slice(from + old[0].length)
      }
    }
    at += full.length + 1
  }
  const added = `${key} = ${value}`
  if (headerEnd >= 0) return raw.slice(0, headerEnd) + eol + added + raw.slice(headerEnd)
  const gap = !raw || /\n\r?\n$/.test(raw) ? '' : raw.endsWith('\n') ? eol : eol + eol
  return `${raw}${gap}[${table}]${eol}${added}${eol}`
}

/**
 * Pure: set one value, as in `setSetting(raw, 'talk.chat', 'model', 'sonnet')`.
 * Every other byte stays as it was. Null, with nothing changed, when the file
 * writes this value in a way that takes a person: dotted keys, inline tables, a
 * value over several lines. Reading the result back is what makes this safe.
 */
export function setSetting(
  raw: string, table: string, key: string, value: string | number | boolean
): string | null {
  try {
    const wanted = parse(raw) as Table
    let node = wanted
    for (const part of table.split('.')) {
      const next = Object.hasOwn(node, part) ? node[part] : (node[part] = {})
      if (!isTable(next)) return null
      node = next
    }
    if (Object.is(node[key], value)) return raw
    node[key] = value
    const text = replaceValue(raw, table, key, stringify({ value }).trim().replace(/^value = /, ''))
    return text !== null && same(parse(text), wanted) ? text : null
  } catch {
    return null
  }
}

/** Where questions go, and a key with them: an address, or a provider that has its
 *  own. A slash at the end of an address makes no difference. */
export const chatPlace = ({ provider, baseUrl }: Pick<Settings['talk']['chat'], 'provider' | 'baseUrl'>): string =>
  (['ollama', 'openai-compat', 'none'].includes(provider) && baseUrl.replace(/\/+$/, '')) || provider

/** The API key in the file and the one place it is for, if the file says so. */
export function fileApiKey(raw: string): { key: string; owner: string } | null {
  try {
    const { talk } = parse(raw)
    const chat = isTable(talk) ? talk.chat : undefined
    if (!isTable(chat) || typeof chat.apiKey !== 'string' || !chat.apiKey) return null
    return { key: chat.apiKey, owner: typeof chat.apiKeyFor === 'string' ? chat.apiKeyFor.replace(/\/+$/, '') : '' }
  } catch {
    return null
  }
}

/** `next` for a change of `raw` in the form. The key in the file stays with the place
 *  it was for, which nobody can tell any more once the provider or the address is
 *  another one. Null like `setSetting`. */
export function keepKeyPlace(raw: string, next: string): string | null {
  const [was, now] = [raw, next].map((text) => parseSettings(text).talk.chat)
  const same = was.provider === now.provider && chatPlace(was) === chatPlace(now)
  return !same && fileApiKey(raw)?.owner === '' ? setSetting(next, 'talk.chat', 'apiKeyFor', chatPlace(was)) : next
}

/** For a control outside the form, which has to say when nothing changed. */
function changeSetting(raw: string, table: string, key: string, value: string | boolean): string {
  const text = setSetting(raw, table, key, value)
  if (text === null) throw new Error(`Nodebook can't safely change “${key}” under [${table}]. Change it in Settings → Edit the file.`)
  return text
}

export type ThemeMode = 'system' | 'dark' | 'light'

/**
 * Pure: apply a quick theme choice. `system` → followSystem=true (keeps the
 * dark/light picks); `dark`/`light` → followSystem=false + name set. Throws, in
 * words for the reader, when the file has to be changed by hand.
 */
export function setThemeMode(raw: string, mode: ThemeMode): string {
  const text = changeSetting(raw, 'theme', 'followSystem', mode === 'system')
  return mode === 'system' ? text : changeSetting(text, 'theme', 'name', mode)
}

/** Pure: turn `[talk] enabled` on or off, on the same terms. */
export const setTalkEnabled = (raw: string, enabled: boolean): string => changeSetting(raw, 'talk', 'enabled', enabled)
