import { useRef, useState } from 'react'
import type { DistillEstimate, DistillReadingEstimate } from '@shared/types'
import { coveragePercent, readingSteps } from './readingCoverage'
import { CommandPreview } from './CommandControls'

export function vaultReadingDisclosure(estimate: DistillEstimate, mode: 'full' | 'sample'): string {
  const vault = estimate.vault
  if (!vault?.destination) return ''
  const count = mode === 'full' ? vault.fullNotes : vault.sampleNotes
  return `Send passages from ${count} of ${vault.notes} vault ${vault.notes === 1 ? 'note' : 'notes'} to ${vault.destination}.`
}

export function ReadingPlanDialog({ estimate, warnings, preview, onChoose, onCancel }: {
  estimate: DistillEstimate
  warnings: string
  preview: (from: DistillEstimate, sampleCalls: number) => Promise<DistillEstimate>
  onChoose: (choice: 'full' | 'sample', estimate: DistillEstimate) => void
  onCancel: () => void
}): React.JSX.Element {
  const updatingSample = useRef(false)
  const [busy, setBusy] = useState(false)
  const [size, setSize] = useState(String(estimate.sample.calls))
  const [shown, setShown] = useState(estimate)
  const [error, setError] = useState('')
  const count = Number(size)
  const valid = /^[0-9]+$/.test(size) && count >= 1 && count <= estimate.full.calls
  const ready = valid && shown.sample.calls === count && !busy

  async function updateSample(): Promise<void> {
    if (!valid || ready || updatingSample.current) return
    updatingSample.current = true
    setBusy(true)
    setError('')
    try {
      setShown(await preview(shown, count))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      updatingSample.current = false
      setBusy(false)
    }
  }

  const describe = ({ calls, coverage }: DistillReadingEstimate): string =>
    `${readingSteps(calls)} · ${coveragePercent(coverage)} of extracted text`

  function choose(mode: 'full' | 'sample'): void {
    if (updatingSample.current || (mode === 'sample' && !ready)) return
    onChoose(mode, shown)
  }

  return (
    <CommandPreview
      title="Choose how much to read"
      className="reading-plan-dialog"
      onCancel={onCancel}
      actions={<>
          <button type="button" className="modal-btn" onClick={onCancel}>Cancel</button>
          <button type="button" className="modal-btn" disabled={busy} onClick={() => choose('full')}>Read in full</button>
          <button type="button" className="modal-btn modal-btn-primary" disabled={!ready} onClick={() => choose('sample')}>
            Read sample
          </button>
      </>}
    >
      <p>Your saved budget is {readingSteps(estimate.maxCalls)}.</p>
      {estimate.vault && <p>Your focus and draft note text may also be sent. The result stays staged until you merge it.</p>}
      {warnings && <p>{warnings}</p>}
      <div className="reading-plan-options">
        <section aria-label="Full reading">
          <h3>Full reading</h3>
          <p>{describe(estimate.full)}</p>
          {shown.vault && <p>{vaultReadingDisclosure(shown, 'full')}</p>}
        </section>
        <section aria-label="Sample reading">
          <h3>Evenly spaced sample</h3>
          <label htmlFor="sample-reading-steps">Sample steps for this {estimate.vault ? 'vault' : 'document'}</label>
          <form onSubmit={(event) => { event.preventDefault(); void updateSample() }}>
            <input className="modal-input" id="sample-reading-steps" type="text" inputMode="numeric"
              value={size} aria-describedby="sample-reading-preview" aria-invalid={!valid}
              onChange={(event) => { setError(''); setSize(event.target.value) }} />
            <button type="submit" className="modal-btn" disabled={!valid || ready || busy}>Update sample</button>
          </form>
          <p id="sample-reading-preview" role="status">
            {!valid ? `Enter 1 to ${estimate.full.calls} steps.` :
              error || (busy ? 'Updating sample coverage…' :
                ready ? [describe(shown.sample), vaultReadingDisclosure(shown, 'sample')].filter(Boolean).join('. ') : 'Update the sample to see its coverage.')}
          </p>
        </section>
      </div>
    </CommandPreview>
  )
}
