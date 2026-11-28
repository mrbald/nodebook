import { join } from 'node:path'
import { atomicWrite, runDir } from './artifact'
import { readLocalFile, localDirectory } from './figureFiles'
import { inputBudgetFor, type ProviderConfig } from '../rag/provider'
import { ANTHROPIC_DEFAULT_MODEL } from '../rag/chat'

import type { BookFocus, ModelStage, BookStage } from '../../shared/bookExchange'
import { DISTILL_FOCUS_MAX } from '../../shared/types'
import { FOCUS_LENSES } from '../../shared/distillFocus'
import { EXTRACTION_TEMPLATE_VERSION, VAULT_EXTRACTION_TEMPLATE_VERSION } from './extract'
import { publicPromptTemplate } from './promptTemplates'
import { PROMPT_MEMBERS, PROMPT_SUMMARY } from './themes'
const stages = ['extraction', 'grouping', 'theme-naming'] as const
const providers = ['anthropic', 'ollama', 'openai-compat', 'codex-cli', 'claude-cli', 'transformers.js', 'custom'] as const
const modes = ['hosted', 'local', 'unknown'] as const
type Execution = typeof modes[number]

// These are public identifiers, not patterns: a private deployment or file name
// may start with the same letters as an official model.
const publicModels = new Set([
  'gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.2-terra', 'gpt-6.1-sol', 'gpt-6.1-terra',
  'gpt-6-sol', 'gpt-6-astra', 'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5',
  'claude-opus-5', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-opus-4-6', ANTHROPIC_DEFAULT_MODEL,
  'llama3.2', 'Xenova/multilingual-e5-base', 'Xenova/multilingual-e5-small',
  'Xenova/all-MiniLM-L6-v2', 'Xenova/bge-small-en-v1.5', 'onnx-community/embeddinggemma-2-ONNX'
])
function publicModel(value: unknown): string {
  if (!value || value === 'unknown') return 'unknown'
  return typeof value === 'string' && publicModels.has(value) ? value : 'custom'
}

const safeVersion = (value: unknown): string =>
  typeof value === 'string' && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(value) ? value : 'unknown'
const positive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0

function publicThemeSample(entry: Partial<BookStage> & { templateSha256?: unknown }): BookStage['themeSample'] {
  const sample = entry.themeSample
  if (sample?.maxMembers === PROMPT_MEMBERS && sample.maxSummaryLength === PROMPT_SUMMARY &&
    (sample.selection === 'first' || sample.selection === 'medoid-spread')) {
    return { selection: sample.selection, maxMembers: PROMPT_MEMBERS, maxSummaryLength: PROMPT_SUMMARY }
  }
  // Older v1 naming stages lacked both the sample marker and a prompt digest.
  if (sample === undefined && entry.template === undefined && entry.templateSha256 === undefined) {
    return { selection: 'first', maxMembers: PROMPT_MEMBERS, maxSummaryLength: PROMPT_SUMMARY }
  }
  return undefined
}

/** Rebuild each field also on export: local history and imported metadata may
 * have been written by a different version or edited outside Nodebook. */
export function publicStageHistory(raw: unknown): BookStage[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((entry: (Partial<BookStage> & { templateSha256?: unknown }) | null) => {
    if (!entry || !positive(entry.attempt) || !stages.includes(entry.stage!) || entry.pipelineVersion !== 1) return []
    // Only v1 predates pinned prompt hashes.
    const template = entry.templateVersion === 2 && entry.template === undefined && entry.templateSha256 === undefined
      ? undefined
      : publicPromptTemplate(entry.stage!, entry.templateVersion, entry.template, entry.templateSha256)
    const themeSample = entry.stage === 'theme-naming' && template ? publicThemeSample(entry) : undefined
    return [{
      attempt: entry.attempt, stage: entry.stage!, appVersion: safeVersion(entry.appVersion),
      pipelineVersion: 1, ...(template ? { templateVersion: entry.templateVersion, template } : {}),
      ...(themeSample ? { themeSample } : {}),
      provider: providers.includes(entry.provider!) ? entry.provider! : 'custom',
      execution: modes.includes(entry.execution!) ? entry.execution! : 'unknown',
      model: publicModel(entry.model),
      ...(entry.engineVersion && safeVersion(entry.engineVersion) !== 'unknown' ? { engineVersion: safeVersion(entry.engineVersion) } : {}),
      ...(positive(entry.maxOutputTokens) ? { maxOutputTokens: entry.maxOutputTokens } : {}),
      ...(positive(entry.inputBudgetWeight) ? { inputBudgetWeight: entry.inputBudgetWeight } : {})
    }]
  })
}

/** One copy of each public template makes an archive self-contained. Local
 * history can resolve its compact references against the built-in catalog. */
export function storeStages(stages: BookStage[], embedTemplates: boolean) {
  const embedded = new Set<string>()
  return stages.map(({ template, ...row }) => {
    if (!template) return row
    if (!embedTemplates || embedded.has(template.sha256)) return { ...row, templateSha256: template.sha256 }
    embedded.add(template.sha256)
    return { ...row, template }
  })
}

export function readStageHistory(vault: string, id: string): BookStage[] {
  const bytes = readLocalFile(vault, join(runDir(vault, id), 'stages.json'), 2 * 1024 * 1024)
  try {
    return bytes ? publicStageHistory(JSON.parse(bytes.toString('utf8'))) : []
  } catch {
    return []
  }
}

function endpointExecution(cfg: ProviderConfig): Execution {
  if (cfg.kind === 'anthropic' || cfg.kind === 'codex-cli' || cfg.kind === 'claude-cli') return 'hosted'
  if (cfg.kind === 'ollama' && !cfg.baseUrl) return 'local'
  if (cfg.kind === 'ollama' || cfg.kind === 'openai-compat') {
    try {
      const host = new URL(cfg.baseUrl ?? '').hostname
      if (['localhost', '127.0.0.1', '[::1]'].includes(host)) return 'local'
      if (host === 'api.openai.com') return 'hosted'
    } catch { /* Unknown endpoint. */ }
  }
  return 'unknown'
}

export function stageRecorder(vault: string, id: string, cfg: ProviderConfig, embedModel: string, version: string, vaultReading = false): (stage: ModelStage, observed?: { model?: string; engineVersion?: string }) => void {
  const history = readStageHistory(vault, id)
  const seen = new Map<ModelStage, number>()
  const confirmed = new Set<ModelStage>()
  const attempt = history.reduce((n, row) => Math.max(n, row.attempt), 0) + 1
  return (stage, observed) => {
    const at = seen.get(stage)
    if (at !== undefined && !observed) return
    const grouping = stage === 'grouping'
    const provider = grouping ? 'transformers.js' : providers.find(p => p === cfg.kind) ?? 'custom'
    const model = observed?.model ?? (grouping ? embedModel : cfg.kind === 'cli' ? '' :
      cfg.model || (cfg.kind === 'anthropic' ? ANTHROPIC_DEFAULT_MODEL : ''))
    const engineVersion = safeVersion(observed?.engineVersion)
    const templateVersion = stage === 'extraction'
      ? (vaultReading ? VAULT_EXTRACTION_TEMPLATE_VERSION : EXTRACTION_TEMPLATE_VERSION) : 1
    const template = publicPromptTemplate(stage, templateVersion)
    const record: BookStage = {
      attempt, stage, appVersion: safeVersion(version), pipelineVersion: 1,
      ...(stage === 'theme-naming' ? { themeSample: {
        selection: 'medoid-spread' as const, maxMembers: PROMPT_MEMBERS, maxSummaryLength: PROMPT_SUMMARY
      } } : {}),
      ...(engineVersion !== 'unknown' ? { engineVersion } : {}),
      ...(!grouping && cfg.kind === 'anthropic' ? { maxOutputTokens: 4096 } : {}),
      provider, execution: grouping ? 'local' : endpointExecution(cfg), model: publicModel(model),
      ...(template ? { templateVersion, template, inputBudgetWeight: inputBudgetFor(cfg) } : {})
    }
    const firstReceipt = !confirmed.has(stage)
    if (observed) confirmed.add(stage)
    if (at !== undefined && JSON.stringify(history[at]) === JSON.stringify(record)) return
    const dir = runDir(vault, id)
    if (!localDirectory(vault, dir)) throw new Error('Staged run is unavailable.')
    if (at === undefined || (!firstReceipt && history[at].model !== record.model)) seen.set(stage, history.push(record) - 1)
    else history[at] = record
    atomicWrite(join(dir, 'stages.json'), JSON.stringify(storeStages(history, false)))
  }
}

function validFocus(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= DISTILL_FOCUS_MAX &&
    value === value.replace(/\s+/g, ' ').trim() && !/\p{Cc}/u.test(value)
}

export function publicFocus(raw: unknown): BookFocus | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const focus = raw as Partial<BookFocus>
  if (focus.kind === 'general') return { kind: 'general' }
  if (focus.kind === 'preset') {
    const preset = FOCUS_LENSES.find(lens => lens.id === focus.preset)
    return preset ? { kind: 'preset', preset: preset.id, text: preset.value } : undefined
  }
  if (focus.kind === 'custom') {
    return { kind: 'custom', ...(validFocus(focus.text) ? { text: focus.text } : {}) }
  }
  return undefined
}

export function readingFocus(value: unknown, recorded: boolean): BookFocus | undefined {
  if (value === undefined) return recorded ? { kind: 'general' } : undefined
  if (!validFocus(value)) return undefined
  const preset = FOCUS_LENSES.find(lens => lens.value === value)
  return preset ? { kind: 'preset', preset: preset.id, text: preset.value } :
    { kind: 'custom', text: value }
}
