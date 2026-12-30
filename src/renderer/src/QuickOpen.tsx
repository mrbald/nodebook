import { useEffect, useMemo, useRef, useState } from 'react'
import { quickRows, type QuickRow, type QuickSources } from './quickRows'
import { useModal } from './useModal'

const isMac = navigator.platform.startsWith('Mac')

/** A menu shortcut as this system writes it. */
function shortcut(accelerator: string): string {
  return isMac
    ? accelerator.replace('CmdOrCtrl+Alt+', '⌥⌘').replace('Shift+', '⇧').replace('CmdOrCtrl+', '⌘')
      .replace('Left', '←').replace('Right', '→')
    : accelerator.replace('Shift+CmdOrCtrl', 'Ctrl+Shift').replace('CmdOrCtrl', 'Ctrl')
}

function describe(row: QuickRow): { key: string; title: string; detail: string } {
  if (row.kind === 'search') return { key: 'search', title: `Search text for “${row.text}”`, detail: '' }
  if (row.kind === 'command') {
    const { cmd, arg, label, accelerator } = row.command
    return { key: `${cmd}:${arg ?? ''}`, title: label, detail: accelerator ? shortcut(accelerator) : 'Command' }
  }
  const folder = row.file.rel.replace(/\\/g, '/').split('/').slice(0, -1).join('/')
  return { key: row.file.path, title: row.file.name, detail: [row.alias, folder].filter(Boolean).join(' · ') }
}

interface Props extends QuickSources {
  onChoose: (row: QuickRow) => void
  onClose: () => void
}

/** The ⌘K box. The keyboard stays in the field while Up and Down move the choice. */
export function QuickOpen({ files, aliases, recent, commands, onChoose, onClose }: Props) {
  const [text, setText] = useState('')
  const [selected, setSelected] = useState(0)
  const modalRef = useModal(onClose)
  const listRef = useRef<HTMLUListElement>(null)
  const rows = useMemo(
    () => quickRows(text, { files, aliases, recent, commands }), [text, files, aliases, recent, commands])
  // The list can shrink under the choice when notes change on disk.
  const current = Math.min(selected, rows.length - 1)

  useEffect(() => {
    listRef.current?.children[current]?.scrollIntoView({ block: 'nearest' })
  }, [current, rows])

  return (
    <div className="modal-overlay quick-open-overlay" onClick={onClose}>
      <div ref={modalRef} className="modal quick-open" role="dialog" aria-modal="true" aria-label="Find a note or command"
        onClick={(e) => e.stopPropagation()}>
        <input
          className="modal-input"
          role="combobox"
          aria-label="Find a note or command"
          aria-expanded={rows.length > 0}
          aria-controls="quick-open-list"
          aria-activedescendant={rows.length ? `quick-open-${current}` : undefined}
          placeholder="Find a note or command"
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            setSelected(0)
          }}
          onKeyDown={(e) => {
            // Enter and the arrows first belong to an unfinished composed character.
            if (e.nativeEvent.isComposing || !rows.length) return
            if (e.key === 'ArrowDown') setSelected((current + 1) % rows.length)
            else if (e.key === 'ArrowUp') setSelected((current + rows.length - 1) % rows.length)
            else if (e.key === 'Enter') onChoose(rows[current])
            else return
            e.preventDefault()
          }}
        />
        <ul className="quick-open-list" id="quick-open-list" role="listbox" aria-label="Results" ref={listRef}>
          {rows.map((row, i) => {
            const { key, title, detail } = describe(row)
            return (
              <li key={`${row.kind}:${key}`} id={`quick-open-${i}`} role="option" aria-selected={i === current}
                onMouseDown={(e) => e.preventDefault()}
                onMouseMove={() => setSelected(i)}
                onClick={() => onChoose(row)}>
                <span className="quick-open-title">{title}</span>
                <span className="quick-open-detail">{detail}</span>
              </li>
            )
          })}
        </ul>
        {!rows.length && <div className="quick-open-empty">Type a note’s file name, alias or folder, or a command.</div>}
      </div>
    </div>
  )
}
