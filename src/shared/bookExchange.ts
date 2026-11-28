import type { DistillReadingOutcome } from './types'
import type { DistillFocusPreset } from './distillFocus'
import type { FigureRef } from './figures'

export interface BookEmbedBatch {
  vectors: number[][]
  model: string
  engineVersion?: string
}

export type ModelStage = 'extraction' | 'grouping' | 'theme-naming'
export interface BookPromptTemplate {
  sha256: string
  system: string
  user: string
  repair: { assistant: string; user: string }
}

export type BookFocus =
  | { kind: 'general' }
  | { kind: 'preset'; preset: DistillFocusPreset; text: string }
  | { kind: 'custom'; text?: string }

export interface BookStage {
  attempt: number
  stage: ModelStage
  appVersion: string
  pipelineVersion: 1
  templateVersion?: 1 | 2 | 3
  template?: BookPromptTemplate
  themeSample?: { selection: 'first' | 'medoid-spread'; maxMembers: number; maxSummaryLength: number }
  provider: 'anthropic' | 'ollama' | 'openai-compat' | 'codex-cli' | 'claude-cli' | 'transformers.js' | 'custom'
  execution: 'hosted' | 'local' | 'unknown'
  model: string
  engineVersion?: string
  maxOutputTokens?: number
  inputBudgetWeight?: number
}

export interface BookProvenance {
  sourceKind?: 'vault'
  reading: DistillReadingOutcome
  stages: BookStage[]
  focus?: BookFocus
  windowWeight: number | null
}

export interface BookEvidence {
  quote: string
  where?: string
  /** Half-open Unicode code point positions in the optional source.md. */
  span?: [number, number]
}

export interface BookEntry {
  id: string
  title: string
  kind: 'concept' | 'entity' | 'claim' | 'theme'
  links: { relation: string; target: string }[]
  members: string[]
  citations: BookEvidence[]
}

export interface PortableBook {
  title: string
  provenance: BookProvenance
  notes: BookEntry[]
  bodies: Record<string, string>
  source?: string
  figures: FigureRef[]
}

/** A preview is tied to the exact archive in main. Bodies, evidence, source and
 * re-encoded figure pixels are what the reader approves before writing it. */
export interface BookExportOptions {
  title?: string
  includeSource: boolean
  includeFigures: boolean
  includeFocus?: boolean
}

export interface BookExportPreview extends PortableBook {
  token: string
  canIncludeFocus: boolean
  images: Record<string, Uint8Array>
}
