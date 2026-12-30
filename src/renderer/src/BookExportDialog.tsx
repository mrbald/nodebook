import { useEffect, useState } from 'react'
import type { BookExportOptions, BookExportPreview } from '@shared/bookExchange'
import type { FigureRef } from '@shared/figures'
import { ProvenanceDetails } from './BookProvenance'
import { useModal } from './useModal'
import { readingCoverageText } from './readingCoverage'

function PreviewFigure({ figure, bytes }: { figure: FigureRef; bytes: Uint8Array }): React.JSX.Element {
  const [src, setSrc] = useState('')
  const [actualSize, setActualSize] = useState(false)
  useEffect(() => {
    const type = figure.ext === 'jpg' ? 'image/jpeg' : `image/${figure.ext}`
    const url = URL.createObjectURL(new Blob([new Uint8Array(bytes).buffer], { type }))
    setSrc(url)
    return () => URL.revokeObjectURL(url)
  }, [bytes, figure.ext])
  return <figure>
    {src && <div className="book-export-image" data-actual-size={actualSize}>
      <img src={src} alt={figure.label} loading="lazy" decoding="async" />
    </div>}
    <figcaption>
      <strong>{figure.label}</strong> · {figure.location}
      {figure.caption && <p>{figure.caption}</p>}
      {figure.ocr && <pre>{figure.ocr}</pre>}
      <button type="button" className="modal-btn" aria-pressed={actualSize} onClick={() => setActualSize((size) => !size)}>
        Actual size
      </button>
    </figcaption>
  </figure>
}

export function BookExportDialog({ runId, vaultDistill = false, onClose }: {
  runId: string
  vaultDistill?: boolean
  onClose: () => void
}): React.JSX.Element {
  const modal = useModal()
  const [options, setOptions] = useState<BookExportOptions>({ includeSource: false, includeFigures: false })
  const [request, setRequest] = useState(options)
  const [preview, setPreview] = useState<BookExportPreview | null>(null)
  const [reviewed, setReviewed] = useState(false)
  const [figuresOpen, setFiguresOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [previewError, setPreviewError] = useState('')
  const [saveError, setSaveError] = useState('')
  const upToDate = options === request

  useEffect(() => {
    let live = true
    let token: string | undefined
    const discard = (id: string): void => { void window.nodebook.bookExportDiscard(id).catch(() => {}) }
    void window.nodebook.bookExportPreview(runId, request).then(
      (result) => {
        if (!live) return discard(result.token)
        token = result.token
        setPreview(result)
      },
      (error: unknown) => {
        if (live) setPreviewError(error instanceof Error ? error.message : String(error))
      }
    )
    return () => {
      live = false
      if (token) discard(token)
    }
  }, [request, runId])

  function update(next: BookExportOptions): void {
    setOptions(next)
    setReviewed(false)
  }

  function refresh(): void {
    setPreview(null)
    setReviewed(false)
    setFiguresOpen(false)
    setPreviewError('')
    setSaveError('')
    const next = { ...options }
    setOptions(next)
    setRequest(next)
  }

  async function save(): Promise<void> {
    if (!preview || !upToDate || !reviewed || saving) return
    setSaving(true)
    setSaveError('')
    try {
      if (await window.nodebook.bookExportSave(preview.token)) onClose()
    } catch (error: unknown) {
      setSaveError(error instanceof Error ? error.message : String(error))
    } finally {
      setSaving(false)
    }
  }

  const close = (): void => { if (!saving) onClose() }
  return <div className="modal-overlay" onClick={close}>
    <div ref={modal} className="modal book-export-dialog" role="dialog" aria-modal="true"
      aria-labelledby="book-export-title" onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => { if (event.key === 'Escape') close() }}>
      <h2 className="modal-title" id="book-export-title">Export distilled notes</h2>
      <div className="book-export-options">
        <label className="book-export-name">Title
          <input className="modal-input" value={options.title ?? preview?.title ?? ''}
            onChange={(event) => update({ ...options, title: event.target.value })} disabled={saving} />
        </label>
        <label><input type="checkbox" checked={options.includeSource} disabled={saving}
          onChange={(event) => update({ ...options, includeSource: event.target.checked })} /> Include source text</label>
        <label><input type="checkbox" checked={options.includeFigures} disabled={saving}
          onChange={(event) => update({ ...options, includeFigures: event.target.checked })} /> Include figures</label>
        {preview?.canIncludeFocus && <label>
          <input type="checkbox" checked={options.includeFocus === true} disabled={saving}
            onChange={(event) => update({ ...options, includeFocus: event.target.checked })} /> Include custom reading focus
        </label>}
        <button type="button" className="modal-btn" disabled={(upToDate && !previewError) || saving} onClick={refresh}>
          Update preview
        </button>
      </div>
      {vaultDistill && options.includeSource && <p>
        If the saved source is available, this includes all captured note text, including passages outside the reading
        sample. Names and paths written in the notes can travel with it.
      </p>}
      <p>Review the title, notes, quotes and any custom focus, source or pictures you include. They can contain names, marks or other private details. Cancel if you want to revise what you share.</p>
      <div className="book-export-review">
        {previewError ? <p role="alert">{previewError}</p> : !upToDate ? (
          <p role="status">Update the preview to review these choices.</p>
        ) : !preview ? <p role="status">Preparing export preview…</p> : <>
          <h3>{preview.title}</h3>
          {preview.provenance.focus?.kind === 'custom' && preview.provenance.focus.text && <>
            <h4>Custom focus included in this export</h4>
            <pre>{preview.provenance.focus.text}</pre>
          </>}
          <details>
            <summary>Provenance</summary>
            <p>{readingCoverageText(preview.provenance.reading)}</p>
            <ProvenanceDetails provenance={preview.provenance} />
          </details>
          <h3>Notes and quotes</h3>
          {preview.notes.length === 0 && <p>This export contains no notes.</p>}
          {preview.notes.map((note) => <details key={note.id}>
            <summary>{note.title}</summary>
            <pre>{preview.bodies[note.id]}</pre>
            {note.citations.map((citation, index) => <div key={index}>
              {citation.where && <strong>{citation.where}</strong>}
              <blockquote>{citation.quote}</blockquote>
            </div>)}
          </details>)}
          {preview.source !== undefined && <details>
            <summary>Source text</summary>
            <pre>{preview.source}</pre>
          </details>}
          {preview.figures.length > 0 && <details onToggle={(event) => setFiguresOpen(event.currentTarget.open)}>
            <summary>Figures ({preview.figures.length})</summary>
            {figuresOpen && preview.figures.map((figure, index) =>
              <PreviewFigure key={`${figure.id}:${index}`} figure={figure} bytes={preview.images[figure.id]} />)}
          </details>}
        </>}
      </div>
      <label className="book-export-reviewed">
        <input type="checkbox" checked={reviewed} disabled={!preview || !upToDate || saving}
          onChange={(event) => setReviewed(event.target.checked)} /> I reviewed the included text and pictures for private details.
      </label>
      {saveError && <p role="alert">{saveError}</p>}
      <div className="modal-actions">
        <button type="button" className="modal-btn" disabled={saving} onClick={close}>Cancel</button>
        <button type="button" className="modal-btn modal-btn-primary"
          disabled={!preview || !upToDate || !reviewed || saving} onClick={() => void save()}>
          {saving ? 'Saving…' : 'Save notes…'}
        </button>
      </div>
    </div>
  </div>
}
