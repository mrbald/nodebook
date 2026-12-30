import { useLayoutEffect, useRef, type KeyboardEvent, type RefObject } from 'react'
import type { OutlineEntry, OutlineRow } from './outlineRows'

/** A suggested outline as a tree of check boxes. It is one stop for Tab: the
 *  arrows move the current line, and Space ticks it. */
export function OutlineTree({ rows, current, focusCurrent, loading, onMove, onTick, onOpen, onMore }: {
  rows: OutlineRow[]
  /** The key of the current line. */
  current: string
  /** Set to true to move the focus to the current line after the next change. */
  focusCurrent: RefObject<boolean>
  loading: boolean
  onMove: (key: string) => void
  onTick: (entry: OutlineEntry) => void
  /** Open or close a branch. */
  onOpen: (entry: OutlineEntry, open: boolean) => void
  onMore: (under: string) => void
}) {
  const tree = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (!focusCurrent.current) return
    focusCurrent.current = false
    tree.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus()
  }, [current, rows, focusCurrent])

  const at = rows.findIndex(({ key }) => key === current)
  const move = (to: number): void => {
    if (!rows[to] || to === at) return
    focusCurrent.current = true
    onMove(rows[to].key)
  }
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    const row = rows[at]
    if (!row) return
    const note = row.kind === 'note' ? row : null
    switch (event.key) {
      case 'ArrowDown': move(at + 1); break
      case 'ArrowUp': move(at - 1); break
      case 'Home': move(0); break
      case 'End': move(rows.length - 1); break
      case 'ArrowRight':
        if (note?.open === false) onOpen(note.entry, true)
        else if (note?.open) move(at + 1)
        break
      case 'ArrowLeft':
        if (note?.open) onOpen(note.entry, false)
        else {
          let above = at
          while (above >= 0 && rows[above].level >= row.level) above--
          move(above)
        }
        break
      case ' ':
        if (row.kind === 'more') onMore(row.under)
        else if (!row.entry.note.known) onTick(row.entry)
        break
      case 'Enter':
        if (row.kind === 'more') onMore(row.under)
        else if (row.open !== undefined) onOpen(row.entry, !row.open)
        break
      default: return
    }
    event.preventDefault()
  }

  return (
    <div className="outline-tree" role="tree" aria-label="Suggested notes" aria-busy={loading} ref={tree}
      onKeyDown={onKeyDown}>
      {rows.map((row) => {
        const line = {
          role: 'treeitem',
          'data-key': row.key,
          'aria-level': row.level,
          'aria-selected': row.key === current,
          tabIndex: row.key === current ? 0 : -1,
          style: { paddingInlineStart: `${(row.level - 1) * 18 + 4}px` },
          onFocus: () => onMove(row.key)
        }
        if (row.kind === 'more') {
          return (
            <div key={row.key} {...line} className="outline-row outline-more" onClick={() => onMore(row.under)}>
              {loading ? 'Loading…' : `${row.count} more`}
            </div>
          )
        }
        const { entry, open, hidden } = row
        const { title, known, similar } = entry.note
        return (
          <div key={row.key} {...line} className="outline-row" aria-expanded={open}
            aria-checked={known ? undefined : entry.ticked}>
            <span className="outline-toggle" aria-hidden="true"
              onClick={open === undefined ? undefined : () => onOpen(entry, !open)}>
              {open === undefined ? '' : open ? '▾' : '▸'}
            </span>
            {!known && <span className="outline-check" aria-hidden="true" onClick={() => onTick(entry)}>
              {entry.ticked ? '✓' : ''}
            </span>}
            <span className="outline-title">{title}</span>
            {known && <span className="outline-tag">in the outline</span>}
            {similar && <span className="outline-tag" title="No link joins this note to the one above it.">similar</span>}
            {hidden > 0 && <span className="outline-tag">{hidden} ticked inside</span>}
          </div>
        )
      })}
    </div>
  )
}
