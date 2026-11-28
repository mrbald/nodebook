import type { DistillVaultEvidence } from '@shared/types'
import { useModal } from './useModal'

export function VaultEvidenceDialog({ evidence, onClose }: {
  evidence: DistillVaultEvidence
  onClose: () => void
}): React.JSX.Element {
  const modal = useModal()
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div ref={modal} className="modal" role="dialog" aria-modal="true" aria-labelledby="vault-evidence-title"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => { if (event.key === 'Escape') onClose() }}>
        <h2 className="modal-title" id="vault-evidence-title">{evidence.title}</h2>
        <p>{evidence.kind === 'snapshot'
          ? 'Saved vault snapshot. The original note has changed or is unavailable.'
          : 'Verified original note'}</p>
        <div className="vault-evidence-passage"><SourcePassage {...evidence} /></div>
        <div className="modal-actions"><button className="modal-btn" onClick={onClose}>Close</button></div>
      </div>
    </div>
  )
}

/** Show the verified range with surrounding text in a read-only pane. */
export function SourcePassage({ text, start, end }: {
  text: string
  start: number
  end: number
}): React.JSX.Element {
  const context = 1200
  const from = Math.max(0, start - context)
  const to = Math.min(text.length, end + context)
  return (
    <div className="staged-source">
      {from > 0 && <span className="staged-source-cut">…</span>}
      {text.slice(from, start)}
      <mark>{text.slice(start, end)}</mark>
      {text.slice(end, to)}
      {to < text.length && <span className="staged-source-cut">…</span>}
    </div>
  )
}
