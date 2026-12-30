import { useEffect, useId, useMemo, useRef, useState } from 'react'
import type { NoteAlias } from '@shared/markdown/resolveTarget'
import type { MarkdownFile, OutlineNote, OutlinePreview, SaveOutlineRequest, SaveOutlineResult } from '@shared/types'
import { CentreField, type Centre } from './CentreField'
import { ipcMessage } from './ipcMessage'
import {
  moreKey, outlineEntries, outlineRows, tickedNotes, toggleTick, type OutlineEntry, type OutlineTicks
} from './outlineRows'
import { OutlineTree } from './OutlineTree'
import { quickRows } from './quickRows'
import { useModal } from './useModal'
import './outlineDialog.css'

/** Where a suggestion starts. With nothing named, it is the whole vault. */
export interface OutlineStart {
  centre?: string
  /** The `.map.md` to add to. */
  outline?: string
  /** A book that is not merged. */
  runId?: string
}

interface Question {
  centre?: string
  more: string[]
}

const NO_TICKS: OutlineTicks = new Map()
const countNotes = (n: number): string => `${n.toLocaleString()} note${n === 1 ? '' : 's'}`
const isMap = (path: string): boolean => /\.map\.md$/i.test(path)
const folderOf = (rel: string): string => rel.replace(/\\/g, '/').split('/').slice(0, -1).join('/')

/** The notes listed under one note, or at the top for `''`. */
function listedUnder(preview: OutlinePreview | undefined, under: string): OutlineNote[] {
  const find = (notes: OutlineNote[]): OutlineNote[] | undefined => {
    for (const { path, children } of notes) {
      const found = path === under ? children : find(children)
      if (found) return found
    }
    return undefined
  }
  return (under ? find(preview?.notes ?? []) : preview?.notes) ?? []
}

/** Why there is nothing to tick. */
function nothing(outline?: string, centre?: string): string {
  if (centre !== undefined) return 'No other notes are linked to this one. Start from another note.'
  return outline ? 'Nothing to add. The notes linked to this outline are already in it.' : 'No notes here are linked yet.'
}

/** Suggest an outline: look at the tree, tick notes, and save them to a `.map.md`. */
export function OutlineDialog({ vault, start, files, aliases, onOpen, onSaved, onClose }: {
  vault: string
  start: OutlineStart
  files: MarkdownFile[]
  aliases: readonly NoteAlias[]
  /** Leave the dialog for a note. */
  onOpen: (note: { path: string; title: string }) => void
  onSaved: (result: Extract<SaveOutlineResult, { status: 'saved' }>) => void
  onClose: () => void
}) {
  const { outline, runId } = start
  const id = useId()
  // Each question gets one answer. Until then the last tree stays on screen.
  const [question, setQuestion] = useState<Question>({ centre: start.centre, more: [] })
  const [answer, setAnswer] = useState<{ question: Question; preview?: OutlinePreview; error?: string } | null>(null)
  const [ticks, setTicks] = useState(NO_TICKS)
  const [opened, setOpened] = useState<ReadonlyMap<string, boolean>>(new Map())
  const [line, setLine] = useState('')
  const [typedCentre, setTypedCentre] = useState<string | null>(null)
  const [typedName, setTypedName] = useState<string | null>(null)
  const [problem, setProblem] = useState('')
  const [excerpt, setExcerpt] = useState<{ path: string; text: string } | null>(null)
  const nameField = useRef<HTMLInputElement>(null)
  const focusLine = useRef(false)
  const loadingUnder = useRef<{ under: string; listed: Set<string> } | null>(null)
  const saving = useRef(false)
  const onScreen = useRef(true)
  const modal = useModal(() => typedCentre === null ? onClose() : setTypedCentre(null))

  useEffect(() => {
    onScreen.current = true
    return () => { onScreen.current = false }
  }, [])

  useEffect(() => {
    let live = true
    window.nodebook.suggestOutline(vault, id, { ...question, outline, runId }).then((preview) => {
      if (!live || !preview) return
      // The line that asked for more moves or goes. Go on at the first note it brought.
      const asked = loadingUnder.current
      loadingUnder.current = null
      if (asked && document.activeElement?.getAttribute('data-key') === moreKey(asked.under)) {
        const first = listedUnder(preview, asked.under).find(({ path }) => !asked.listed.has(path))
        if (first) {
          focusLine.current = true
          setLine(first.path)
        }
      }
      setAnswer({ question, preview })
    }, (err) => {
      if (live) setAnswer((before) => ({ ...before, question, error: ipcMessage(err) }))
    })
    return () => {
      live = false
      window.nodebook.cancelSuggestOutline(id)
    }
  }, [vault, id, question, outline, runId])

  const loading = answer?.question !== question
  const preview = answer?.preview
  const entries = useMemo(() => outlineEntries(preview?.notes ?? [], ticks), [preview, ticks])
  const rows = useMemo(
    () => outlineRows(preview?.notes ?? [], preview?.more ?? 0, entries, opened), [preview, entries, opened])
  const currentRow = rows.find(({ key }) => key === line) ?? rows[0]
  const note = currentRow?.kind === 'note' ? currentRow.entry.note : undefined
  const offered = entries.filter((entry) => !entry.note.known).length
  const ticked = useMemo(() => tickedNotes(entries), [entries])

  const notePath = note?.path
  useEffect(() => {
    if (!notePath) return
    let live = true
    window.nodebook.notePreview(notePath, runId).catch(() => '')
      .then((text) => { if (live) setExcerpt({ path: notePath, text }) })
    return () => { live = false }
  }, [notePath, runId])

  // --- Where the tree starts ---
  const { centre } = question
  const everything: Centre = { title: outline ? 'Whole outline' : runId ? 'Whole book' : 'Whole vault' }
  const centreFile = files.find(({ path }) => path === centre)
  const centreTitle = centre === undefined ? everything.title :
    centreFile?.name ?? preview?.centres.find(({ path }) => path === centre)?.title ?? 'This note'
  const centres = useMemo((): Centre[] => {
    const text = typedCentre?.trim().toLowerCase() ?? ''
    const known = preview?.centres ?? []
    if (!text || runId) return known.filter(({ title }) => title.toLowerCase().includes(text))
    return quickRows(text, { files: files.filter(({ path }) => !isMap(path)), aliases, recent: [], commands: [] })
      .flatMap((row) => row.kind === 'note'
        ? { path: row.file.path, title: row.file.name, detail: folderOf(row.file.rel) } : [])
  }, [typedCentre, preview, runId, files, aliases])
  const pickCentre = ({ path }: Centre): void => {
    setTypedCentre(null)
    if (path === centre) return
    // Another centre gives another tree, so it starts afresh.
    setTicks(NO_TICKS)
    setOpened(new Map())
    setLine('')
    setProblem('')
    setAnswer(null)
    setQuestion({ centre: path, more: [] })
  }

  // --- The tree ---
  const loadMore = (under: string): void => {
    loadingUnder.current = { under, listed: new Set(listedUnder(preview, under).map(({ path }) => path)) }
    setQuestion(({ centre, more }) => ({ centre, more: [...more, under] }))
  }
  const openBranch = ({ note }: OutlineEntry, open: boolean): void => {
    setOpened(new Map(opened).set(note.path, open))
    if (open && !note.children.length) loadMore(note.path)
  }

  // --- Saving ---
  const name = typedName ?? (centre === undefined ? 'Vault outline' : `${centreTitle} outline`)
  const blocked = preview?.blocked
  const canSave = !!preview && !blocked && ticked.length > 0
  const save = async (): Promise<void> => {
    if (!canSave || loading || saving.current) return
    saving.current = true
    setProblem('')
    const file: SaveOutlineRequest['file'] = outline ? { path: outline, base: preview.base } : { name, beside: centre }
    try {
      const result = await window.nodebook.saveOutline(vault, { file, notes: ticked, links: preview.links })
      if (!onScreen.current) return
      if (result.status === 'saved') onSaved(result)
      else if (result.status === 'changed') {
        setProblem(`${result.notes ? 'Some notes' : 'The outline'} changed since this was suggested. This is a new suggestion with your ticks. Check it, then ${outline ? 'add the notes' : 'save the outline'}.`)
        setQuestion((asked) => ({ ...asked }))
      } else {
        setProblem(result.status === 'taken' ? 'There is already an outline with this name.' : result.reason)
        nameField.current?.select()
      }
    } catch (err) {
      if (onScreen.current) setProblem(ipcMessage(err))
    } finally {
      saving.current = false
    }
  }

  const failure = problem || (loading ? '' : answer?.error)
  const outlineName = files.find(({ path }) => path === outline)?.name.replace(/\.map$/i, '')
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div ref={modal} className="modal outline-dialog" role="dialog" aria-modal="true" aria-labelledby={`${id}-title`}
        onClick={(e) => e.stopPropagation()}>
        <h2 className="modal-title" id={`${id}-title`}>
          {outline ? `Suggest additions to “${outlineName ?? 'this outline'}”` : 'Suggest an outline'}
        </h2>
        <CentreField title={centreTitle} typed={typedCentre} onType={setTypedCentre} onPick={pickCentre}
          options={typedCentre?.trim() ? centres : [everything, ...centres]} />
        <p className="outline-status" role="status">
          {loading && !rows.length ? 'Finding notes…' : answer?.error ? '' : offered
            ? `${countNotes(offered)} found. Clear the ones you do not want.` : nothing(outline, centre)}
        </p>
        <OutlineTree rows={rows} current={currentRow?.key ?? ''} focusCurrent={focusLine} loading={loading}
          onMove={setLine} onTick={(entry) => setTicks(toggleTick(entries, entry))} onOpen={openBranch} onMore={loadMore} />
        <section className="outline-excerpt" aria-label="First lines of the note">
          {note && <>
            <div className="outline-excerpt-head">
              <strong>{note.title}</strong>
              <button type="button" className="status-btn" onClick={() => onOpen(note)}>Open</button>
            </div>
            <p>{excerpt?.path !== note.path ? '' : excerpt.text || 'This note has no text to show.'}</p>
          </>}
        </section>
        {failure && <p className="outline-problem" role="alert">{failure}</p>}
        {blocked ? <p className="outline-blocked">{blocked}</p> : !outline && (
          <div className="outline-field">
            <label htmlFor={`${id}-name`}>Name</label>
            <input id={`${id}-name`} ref={nameField} className="modal-input" value={name} spellCheck={false}
              aria-describedby={`${id}-place`}
              onChange={(e) => setTypedName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) void save() }} />
            <span className="outline-place" id={`${id}-place`}>
              .map.md in {folderOf(centreFile?.rel ?? '') || 'the vault’s top folder'}
            </span>
          </div>
        )}
        <div className="modal-actions">
          <button type="button" className="modal-btn" onClick={onClose}>Cancel</button>
          {!blocked && (
            <button type="button" className="modal-btn modal-btn-primary" disabled={!canSave} aria-disabled={loading}
              onClick={() => void save()}>
              {outline ? `Add ${countNotes(ticked.length)}` : `Save outline (${countNotes(ticked.length)})`}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
