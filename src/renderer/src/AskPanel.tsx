import { useLayoutEffect, useRef } from 'react'
import type { Citation } from '@shared/types'
import { renderAskMarkdown } from './markdownRender'
import type { AskState } from './talk/useAsk'

interface Props {
  state: AskState
  /** Put the keyboard in the question when the panel opens. */
  takeFocus: boolean
  onOpenPassage: (citation: Citation) => void
  /** Open an external URL in the answer. */
  openExternal: (url: string) => void
  onClose: () => void
}

/**
 * The "Ask" panel: a question → a streamed, note-grounded answer + the source
 * notes it drew on (clickable). Only the retrieved passages are sent to the
 * model; the answer streams in token-by-token. What it shows lives in `useAsk`,
 * so closing the panel loses nothing.
 */
export function AskPanel({ state, takeFocus, onOpenPassage, openExternal, onClose }: Props) {
  const { question, asked, answer, citations, busy, error, scrollTop } = state
  const body = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { body.current!.scrollTop = scrollTop.current }, [scrollTop])
  const rendered = busy ? null : renderAskMarkdown(answer, citations)

  // The rendered answer is markdown (html:false → safe). Delegate clicks:
  // a [[wikilink]] citation opens the note; an external link opens in the OS.
  const onAnswerClick = (e: React.MouseEvent<HTMLDivElement>): void => {
    const a = (e.target as HTMLElement).closest('a')
    if (!a) return
    e.preventDefault()
    if (a.classList.contains('ask-citation')) {
      const citation = citations.find((c) => c.id === a.getAttribute('data-target'))
      if (citation) onOpenPassage(citation)
    } else {
      const href = a.getAttribute('href')
      if (href) openExternal(href)
    }
  }

  return (
    <div className="ask-pane">
      <div className="ask-header">
        <span className="ask-title">Ask your notes</span>
        <button className="settings-reset" onClick={onClose}>
          Close
        </button>
      </div>

      <form
        className="ask-form"
        onSubmit={(e) => {
          e.preventDefault()
          void state.submit(question)
        }}
      >
        <input
          className="ask-input"
          placeholder="Ask a question about your notes…"
          value={question}
          onChange={(e) => state.setQuestion(e.target.value)}
          autoFocus={takeFocus}
        />
        {busy ? (
          <button key="stop" className="ask-send" type="button" onClick={state.stop}>Stop</button>
        ) : (
          <button key="ask" className="ask-send" type="submit" disabled={!question.trim()}>Ask</button>
        )}
      </form>

      <div className="ask-body" ref={body} onScroll={(e) => { scrollTop.current = e.currentTarget.scrollTop }}>
        {asked && <div className="ask-question">{asked}</div>}
        {error ? (
          <div className="ask-error" role="alert">
            {error}
          </div>
        ) : (
          <>
            {busy ? (
              // Live streaming: plain text (a half-formed markdown fence would
              // render badly mid-stream). Settles into rendered markdown on done.
              <div className="ask-answer">{answer || '…'}</div>
            ) : (
              rendered && answer && (
                <div
                  className="ask-answer ask-answer-rendered md-rendered"
                  onClick={onAnswerClick}
                  dangerouslySetInnerHTML={{
                    __html: rendered.html
                  }}
                />
              )
            )}
            {(() => {
              const renderSource = (c: Citation): React.ReactNode => (
                  <button
                    key={c.id}
                    className="ask-source"
                    onClick={() => onOpenPassage(c)}
                  >
                    {c.title}
                  </button>
              )
              const cited = citations.filter((c) => rendered?.cited.has(c.id))
              const other = citations.filter((c) => !rendered?.cited.has(c.id))
              return (
                <>
                  {cited.length > 0 && (
                    <div className="ask-sources">
                      <div className="ask-sources-label">Cited</div>
                      {cited.map(renderSource)}
                    </div>
                  )}
                  {other.length > 0 && (
                    <div className="ask-sources ask-sources-other">
                      <div className="ask-sources-label">Also sent to the model</div>
                      {other.map(renderSource)}
                    </div>
                  )}
                </>
              )
            })()}
          </>
        )}
        {!asked && (
          <p className="ask-hint">
            Ask sends relevant passages to the configured chat provider. Click a citation
            to see its passage in the note.
          </p>
        )}
      </div>
    </div>
  )
}
