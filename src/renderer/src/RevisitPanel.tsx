import { useCallback, useEffect, useRef, useState } from 'react'
import { localDay } from '@shared/day'
import type { RevisitNote } from '@shared/types'

/** The reader's date. It changes at midnight on a window that stays open. */
function useToday(): string {
  const [today, setToday] = useState(() => localDay(new Date()))
  useEffect(() => {
    const timer = setInterval(() => setToday(localDay(new Date())), 30_000)
    return () => clearInterval(timer)
  }, [])
  return today
}

/** Today's notes to revisit. Null until they arrive; read again when `reloadKey` changes. */
function useRevisitNotes(reloadKey: number): { notes: RevisitNote[] | null; failed: boolean; reload: () => Promise<void> } {
  const [notes, setNotes] = useState<RevisitNote[] | null>(null)
  const [failed, setFailed] = useState(false)
  const latest = useRef(0)
  const today = useToday()
  const reload = useCallback(async () => {
    const request = ++latest.current
    const found = await window.nodebook.revisitNotes(localDay(new Date())).catch(() => null)
    // A slower, older request must not bring back a note that was just answered.
    if (request !== latest.current) return
    setNotes(found)
    setFailed(found === null)
  }, [])
  useEffect(() => { void reload() }, [reload, reloadKey, today])
  return { notes, failed, reload }
}

interface Props {
  /** The window ignores the keyboard while it opens this page or saves an answer. */
  waiting: boolean
  reloadKey: number
  onOpen: (path: string) => void
  /** Write the answer to the note. Resolves when it is saved, or was not. */
  onAnswer: (note: RevisitNote, keep: boolean) => Promise<unknown>
  onClose: () => void
}

/** A few older notes worth reading again, each with two answers. */
export function RevisitPanel({ waiting, reloadKey, onOpen, onAnswer, onClose }: Props) {
  const { notes, failed, reload } = useRevisitNotes(reloadKey)
  const [busy, setBusy] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  // The button that had the focus is gone after an answer, as it is on arrival.
  useEffect(() => { if (!waiting) heading.current?.focus() }, [waiting])

  const answer = async (note: RevisitNote, keep: boolean): Promise<void> => {
    setBusy(true)
    await onAnswer(note, keep)
    await reload()
    setBusy(false)
  }

  return (
    <div className="ask-pane">
      <div className="ask-header">
        <h2 className="ask-title" ref={heading} tabIndex={-1}>Revisit notes</h2>
        <button type="button" className="settings-reset" onClick={onClose}>Close</button>
      </div>
      <div className="revisit-body">
        {failed && <p className="ask-hint" role="alert">Couldn’t look for notes to revisit.</p>}
        {notes?.length === 0 && <p className="ask-hint">Nothing to revisit today.</p>}
        {!!notes?.length && (
          <ul className="revisit-list">
            {notes.map((note) => (
              <li key={note.path}>
                <button type="button" className="revisit-title" onClick={() => onOpen(note.path)}>{note.title}</button>
                <span className="revisit-why">{note.why}</span>
                {note.preview && <p>{note.preview}</p>}
                <div className="revisit-answers">
                  <button type="button" className="settings-reset" disabled={busy}
                    aria-label={`Still useful: ${note.title}`} onClick={() => void answer(note, true)}>Still useful</button>
                  <button type="button" className="settings-reset" disabled={busy}
                    aria-label={`Not any more: ${note.title}`} onClick={() => void answer(note, false)}>Not any more</button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

/** A button that is there only when a note's day has come. */
export function RevisitDue({ reloadKey, className, onOpen, children }: {
  reloadKey: number; className: string; onOpen: () => void; children: string
}) {
  const [due, setDue] = useState(false)
  const today = useToday()
  useEffect(() => {
    let latest = true
    void window.nodebook.revisitDue(today).catch(() => false).then((found) => { if (latest) setDue(found) })
    return () => { latest = false }
  }, [reloadKey, today])
  return due && <button type="button" className={className} onClick={onOpen}>{children}</button>
}
