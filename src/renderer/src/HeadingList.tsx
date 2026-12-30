import { useLayoutEffect, useRef } from 'react'
import type { Outline } from './editor/headings'

interface Props {
  outline: Outline
  onOpen: (index: number) => void
  onContextMenu: (index: number, x: number, y: number) => void
}

/** The headings of the open note, with the one at the cursor marked. */
export function HeadingList({ outline: { headings, current }, onOpen, onContextMenu }: Props) {
  const list = useRef<HTMLUListElement>(null)
  const top = headings.reduce((least, { level }) => Math.min(least, level), 6)

  // Keep the marked heading in view. `scrollIntoView` would move the whole panel.
  useLayoutEffect(() => {
    const box = list.current
    const row = box?.querySelector<HTMLElement>('[aria-current]')
    if (!box || !row) return
    const end = row.offsetTop + row.offsetHeight
    if (row.offsetTop < box.scrollTop) box.scrollTop = row.offsetTop
    else if (end > box.scrollTop + box.clientHeight) box.scrollTop = end - box.clientHeight
  }, [current])

  return (
    <section>
      <h2>Headings</h2>
      <ul className="heading-list" ref={list}>
        {headings.map((heading, i) => (
          <li key={i}>
            <button type="button" className="heading-link" aria-current={i === current ? 'location' : undefined}
              style={{ paddingInlineStart: (heading.level - top) * 12 + 6 }} onClick={() => onOpen(i)}
              onContextMenu={(e) => {
                e.preventDefault()
                onContextMenu(i, e.clientX, e.clientY)
              }}>
              {heading.text}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
