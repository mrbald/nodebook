import { useEffect, useState } from 'react'
import { FOCUS_LENSES } from '@shared/distillFocus'
import type { BookProvenance, BookStage } from '@shared/bookExchange'
import { coveragePercent } from './readingCoverage'

const stageLabels = { extraction: 'Extraction', grouping: 'Grouping', 'theme-naming': 'Theme naming' }

function PromptDetails({ stage }: { stage: BookStage }): React.JSX.Element | null {
  if (!stage.template) return stage.stage === 'grouping' ? null : <p>Prompt template is unknown.</p>
  const { sha256, system, user, repair } = stage.template
  const sample = stage.themeSample
  return <details className="book-prompt-template">
    <summary>Prompt template {stage.templateVersion}</summary>
    <p>{'{{…}}'} marks input slots.</p>
    {stage.stage === 'extraction' && <p>
      The focus sentence appears only for a focused reading. The registry appears once it has titles to offer
      within the input budget. The prompt lists each source chunk with its ID and heading if available.
    </p>}
    {stage.stage === 'theme-naming' && (sample ? <p>
      {sample.selection === 'first' ? 'First' : 'Medoid and evenly spaced'} notes from each group, up to {sample.maxMembers}.
      Each summary is up to {sample.maxSummaryLength} characters.
    </p> : <p>Theme member selection is unknown.</p>)}
    <dl>
      <dt>SHA-256</dt><dd><code>{sha256}</code></dd>
      <dt>System message</dt><dd><pre>{system}</pre></dd>
      <dt>User message</dt><dd><pre>{user}</pre></dd>
      <dt>Retry after invalid JSON</dt><dd>
        <p>Reuse the system and user messages above, then append the following messages.</p>
        <p>Assistant</p><pre>{repair.assistant}</pre>
        <p>User</p><pre>{repair.user}</pre>
      </dd>
    </dl>
  </details>
}

export function ProvenanceDetails({ provenance }: { provenance: BookProvenance }): React.JSX.Element {
  const { reading, stages, focus, windowWeight } = provenance
  const preset = focus?.kind === 'preset' ? FOCUS_LENSES.find(lens => lens.id === focus.preset) : undefined
  return <>
    <p>
      {reading.mode === 'full' ? 'Full reading.' : reading.mode === 'sample' ? 'Evenly spaced sample.' : 'Reading plan is unknown.'}
      {' '}{reading.plannedSteps ?? 'Unknown'} planned steps.
      {' '}{reading.plannedCoverage === null ? 'Planned coverage is unknown.' :
        `Planned coverage was ${coveragePercent(reading.plannedCoverage)} of extracted text.`}
      {' '}{windowWeight === null ? 'Step size is unknown.' : `Step size was ${windowWeight} in weighted text characters.`}
    </p>
    <p>
      {!focus ? 'Reading focus is unknown.' : focus.kind === 'general' ? 'General reading.' :
        focus.kind === 'preset' ? `Reading focus: ${preset?.label ?? focus.preset}. ${focus.text}` :
          focus.kind === 'custom' && focus.text ? `Custom reading focus: ${focus.text}` :
            'Custom reading focus. Text withheld.'}
    </p>
    {stages.length === 0 ? <p>Model stages are unknown.</p> : (
      <ul>
        {stages.map((stage, index) => (
          <li key={index}>
            <strong>{stageLabels[stage.stage]}</strong> · Run attempt {stage.attempt} · {stage.provider} · {stage.model}
            {' '}· {stage.execution === 'unknown' ? 'execution unknown' : stage.execution}
            {' '}· Nodebook {stage.appVersion}, pipeline {stage.pipelineVersion}
            {stage.engineVersion && ` · Runtime ${stage.engineVersion}`}
            {stage.maxOutputTokens && ` · Output limit ${stage.maxOutputTokens} tokens`}
            {stage.inputBudgetWeight && ` · Input budget ${stage.inputBudgetWeight} weighted characters`}
            <PromptDetails stage={stage} />
          </li>
        ))}
      </ul>
    )}
  </>
}

export function BookProvenanceDisclosure({ runId }: { runId: string }): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [result, setResult] = useState<{ provenance: BookProvenance } | { error: string } | null>(null)

  useEffect(() => {
    if (!open || result) return
    let live = true
    void window.nodebook.bookProvenance(runId).then(
      (provenance) => { if (live) setResult({ provenance }) },
      (error: unknown) => { if (live) setResult({ error: error instanceof Error ? error.message : String(error) }) }
    )
    return () => { live = false }
  }, [open, result, runId])

  return (
    <details className="book-provenance" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>Provenance</summary>
      {result ? 'error' in result ? <p role="alert">{result.error}</p> :
        <ProvenanceDetails provenance={result.provenance} /> : <p role="status">Loading provenance…</p>}
    </details>
  )
}
