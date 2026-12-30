import { useEffect, useId, useRef, useState } from 'react'

/** A note to start from, or everything when `path` is left out. */
export interface Centre {
  path?: string
  title: string
  detail?: string
}

/** The field that names the note in the middle and offers others. The dialog
 *  holds `typed`, so Escape can close this list before the dialog. */
export function CentreField({ title, typed, options, onType, onPick }: {
  title: string
  /** What the reader typed. Null while the list is closed. */
  typed: string | null
  options: Centre[]
  onType: (text: string | null) => void
  onPick: (centre: Centre) => void
}) {
  const id = useId()
  const list = useRef<HTMLUListElement>(null)
  const [selected, setSelected] = useState(0)
  const open = typed !== null
  const current = Math.min(selected, options.length - 1)

  useEffect(() => {
    if (open) list.current?.children[current]?.scrollIntoView({ block: 'nearest' })
  }, [open, current])

  const type = (text: string | null): void => {
    setSelected(0)
    onType(text)
  }

  return (
    <div className="outline-field outline-centre">
      <label htmlFor={`${id}-field`}>Start from</label>
      <input id={`${id}-field`} className="modal-input" role="combobox" autoComplete="off"
        aria-expanded={open && options.length > 0} aria-controls={`${id}-list`} aria-autocomplete="list"
        aria-activedescendant={open && options.length ? `${id}-${current}` : undefined}
        placeholder={title} value={typed ?? title}
        onFocus={(e) => e.target.select()}
        onBlur={() => type(null)}
        onClick={() => { if (!open) type('') }}
        onChange={(e) => type(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'ArrowDown' && !open) type('')
          else if (!open || !options.length) return
          else if (e.key === 'ArrowDown') setSelected((current + 1) % options.length)
          else if (e.key === 'ArrowUp') setSelected((current + options.length - 1) % options.length)
          else if (e.key === 'Enter') onPick(options[current])
          else return
          e.preventDefault()
        }} />
      {open && (
        <ul className="quick-open-list outline-centres" id={`${id}-list`} role="listbox" aria-label="Notes to start from"
          ref={list}>
          {options.map(({ path = '', title, detail }, i) => (
            <li key={path} id={`${id}-${i}`} role="option" aria-selected={i === current}
              // Keep the focus in the field, which closes the list when it leaves.
              onMouseDown={(e) => e.preventDefault()}
              onMouseMove={() => setSelected(i)}
              onClick={() => onPick(options[i])}>
              <span className="quick-open-title">{title}</span>
              {detail && <span className="quick-open-detail">{detail}</span>}
            </li>
          ))}
          {!options.length && <li className="quick-open-empty" role="presentation">No note has that name.</li>}
        </ul>
      )}
    </div>
  )
}
