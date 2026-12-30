import { useMemo, useState, type KeyboardEvent } from 'react'
import type { MapNode } from './map/parseMap'
import { parseMap } from './map/parseMap'

interface TreeNodeProps {
  node: MapNode
  /** Its position, such as `0/2`, which stays the same when branches close. */
  at: string
  onOpen: (link: string) => void
}

const linkTo = (target: string, heading?: string): string => heading ? `${target}#${heading}` : target

/** One row. A row that only holds others is a single button, like a folder in the
 *  file tree. A row that is also a link gets a second button for its triangle. */
function TreeNode({ node, at, onOpen }: TreeNodeProps) {
  const { label, target, heading, children } = node
  const [open, setOpen] = useState(true)
  const hasChildren = children.length > 0
  const toggle = (): void => setOpen((o) => !o)
  const triangle = open ? '▾' : '▸'

  return (
    <li className="map-node">
      {hasChildren && target === undefined ? (
        <button type="button" className="map-node-main" data-at={at} aria-expanded={open} onClick={toggle}>
          <span className="map-node-toggle" aria-hidden="true">{triangle}</span>
          <span className="map-node-label">{label}</span>
        </button>
      ) : (
        <>
          {hasChildren ? (
            <button type="button" className="map-node-toggle" aria-expanded={open}
              aria-label={`Items under ${label}`} onClick={toggle}>{triangle}</button>
          ) : <span className="map-node-toggle" />}
          {target !== undefined ? (
            <button type="button" className="map-node-main map-node-label map-link" data-at={at}
              onClick={() => onOpen(linkTo(target, heading))}>{label}</button>
          ) : <span className="map-node-label">{label}</span>}
        </>
      )}
      {hasChildren && open && (
        <ul className="map-tree">
          {children.map((child, i) => (
            <TreeNode key={i} node={child} at={`${at}/${i}`} onOpen={onOpen} />
          ))}
        </ul>
      )}
    </li>
  )
}

/** Up and Down move between rows. Right opens a row, then steps into it. Left
 *  closes a row, then steps out of it. Plain text has nothing to focus. */
function moveInTree(event: KeyboardEvent<HTMLUListElement>): void {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const node = (event.target as Element).closest('.map-node')
  if (!node) return
  const main = (row: Element | null | undefined) => row?.querySelector<HTMLElement>(':scope > .map-node-main')
  const toggle = node.querySelector<HTMLElement>(':scope > [aria-expanded]')
  const open = toggle?.ariaExpanded === 'true'
  const rows = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('.map-node-main'))
  const at = rows.indexOf(main(node)!)
  switch (event.key) {
    case 'ArrowDown': rows[at + 1]?.focus(); break
    case 'ArrowUp': rows[at - 1]?.focus(); break
    case 'ArrowRight':
      if (toggle && !open) toggle.click()
      else node.querySelector<HTMLElement>(':scope > .map-tree .map-node-main')?.focus()
      break
    case 'ArrowLeft':
      if (open) toggle?.click()
      else main(node.parentElement?.closest('.map-node'))?.focus()
      break
    default: return
  }
  event.preventDefault()
}

interface MapViewProps {
  content: string
  onOpen: (link: string) => void
}

export function MapView({ content, onOpen }: MapViewProps) {
  const parsed = useMemo(() => parseMap(content), [content])

  return (
    <div className="map-view">
      {parsed.title && <h1 className="map-title">{parsed.title}</h1>}
      <ul className="map-tree" onKeyDown={moveInTree}>
        {parsed.nodes.map((node, i) => (
          <TreeNode key={i} node={node} at={String(i)} onOpen={onOpen} />
        ))}
      </ul>
      {parsed.edges.length > 0 && (
        <div className="map-edges">
          <h2>Edges</h2>
          {parsed.edges.map((edge, i) => (
            <div key={i} className="map-edge">
              <button type="button" className="map-link"
                onClick={() => onOpen(linkTo(edge.source, edge.sourceHeading))}>{edge.source || `#${edge.sourceHeading}`}</button>
              <span className="map-edge-rel">{edge.relation}</span>
              <button type="button" className="map-link"
                onClick={() => onOpen(linkTo(edge.target, edge.targetHeading))}>{edge.target || `#${edge.targetHeading}`}</button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
