import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import type { MarkdownFile } from '@shared/types'
import { buildFileTree, type TreeNode } from './fileTreeModel'

export type ContextTarget =
  | { kind: 'file'; file: MarkdownFile }
  | { kind: 'folder'; path: string }
  | { kind: 'root' }

interface FileTreeProps {
  files: MarkdownFile[]
  dirs?: string[]
  active: MarkdownFile | null
  /** Whether the active file has unsaved edits (shows a • on it). */
  dirty?: boolean
  onOpen: (f: MarkdownFile) => void
  onContextMenu?: (target: ContextTarget, x: number, y: number) => void
}

interface FolderNodeProps {
  node: Extract<TreeNode, { type: 'folder' }>
  active: MarkdownFile | null
  dirty?: boolean
  onOpen: (f: MarkdownFile) => void
  depth: number
  onContextMenu?: (target: ContextTarget, x: number, y: number) => void
}

function FolderNode({ node, active, dirty, onOpen, depth, onContextMenu }: FolderNodeProps) {
  const [open, setOpen] = useState(true)
  const activePath = active?.path
  const activeRel = active?.rel

  useEffect(() => {
    if (activePath && activeRel?.startsWith(`${node.path}/`)) setOpen(true)
  }, [activePath, activeRel, node.path])

  return (
    <li>
      <div
        className="tree-folder"
        role="button"
        tabIndex={-1}
        aria-expanded={open}
        style={{ paddingLeft: depth * 12 + 10 }}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            setOpen((o) => !o)
          }
        }}
        onContextMenu={(e) => {
          e.preventDefault()
          e.stopPropagation()
          onContextMenu?.({ kind: 'folder', path: node.path }, e.clientX, e.clientY)
        }}
      >
        <span className="tree-toggle">{open ? '▾' : '▸'}</span>
        {node.name}
      </div>
      {open && (
        <ul className="tree-children">
          {node.children.map((child) => (
            <TreeItem key={child.type === 'folder' ? child.path : child.file.path} node={child} active={active} dirty={dirty} onOpen={onOpen} depth={depth + 1} onContextMenu={onContextMenu} />
          ))}
        </ul>
      )}
    </li>
  )
}

interface TreeItemProps {
  node: TreeNode
  active: MarkdownFile | null
  dirty?: boolean
  onOpen: (f: MarkdownFile) => void
  depth: number
  onContextMenu?: (target: ContextTarget, x: number, y: number) => void
}

function TreeItem({ node, active, dirty, onOpen, depth, onContextMenu }: TreeItemProps) {
  const row = useRef<HTMLDivElement>(null)
  const isActive = node.type === 'file' && active?.path === node.file.path
  useLayoutEffect(() => {
    const current = row.current
    const tree = current?.closest('.file-tree')
    if (!isActive || !current || !tree) return
    const reveal = (): void => current.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    reveal()
    // Sidebar controls can grow after the note opens and reduce the available tree height.
    const resize = new ResizeObserver(reveal)
    resize.observe(tree)
    return () => resize.disconnect()
  }, [isActive])

  if (node.type === 'folder') {
    return (
      <FolderNode
        node={node}
        active={active}
        dirty={dirty}
        onOpen={onOpen}
        depth={depth}
        onContextMenu={onContextMenu}
      />
    )
  }

  return (
    <li>
      <div
        ref={row}
        className={`tree-file${isActive ? ' active' : ''}`}
        role="button"
        tabIndex={-1}
        aria-current={isActive ? 'page' : undefined}
        style={{ paddingLeft: depth * 12 + 10 }}
        onClick={() => onOpen(node.file)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            onOpen(node.file)
          }
        }}
        onContextMenu={(e) => {
          e.preventDefault()
          e.stopPropagation()
          onContextMenu?.({ kind: 'file', file: node.file }, e.clientX, e.clientY)
        }}
      >
        <span className="tree-name">{node.name}</span>
        {isActive && dirty && <span className="tree-dirty">●</span>}
      </div>
    </li>
  )
}

const ROW = '.tree-folder, .tree-file'

/** Up and Down move between rows. Right opens a folder, then steps into it. Left
 *  closes a folder, then steps out of it. */
function moveInTree(event: KeyboardEvent<HTMLUListElement>): void {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const row = (event.target as Element).closest<HTMLElement>(ROW)
  if (!row) return
  const rows = [...event.currentTarget.querySelectorAll<HTMLElement>(ROW)]
  const at = rows.indexOf(row)
  const open = row.ariaExpanded
  switch (event.key) {
    case 'ArrowDown': rows[at + 1]?.focus(); break
    case 'ArrowUp': rows[at - 1]?.focus(); break
    case 'Home': rows[0].focus(); break
    case 'End': rows.at(-1)?.focus(); break
    case 'ArrowRight':
      if (open === 'false') row.click()
      else if (open) row.parentElement?.querySelector<HTMLElement>(`:scope > .tree-children :is(${ROW})`)?.focus()
      break
    case 'ArrowLeft':
      if (open === 'true') row.click()
      else row.closest('.tree-children')?.parentElement?.querySelector<HTMLElement>('.tree-folder')?.focus()
      break
    default: return
  }
  event.preventDefault()
}

export function FileTree({ files, dirs, active, dirty, onOpen, onContextMenu }: FileTreeProps) {
  const tree = useMemo(() => buildFileTree(files, dirs ?? []), [files, dirs])
  // The tree is one stop for Tab. It passes the focus to the last row used, else
  // to the open note. While a row has the focus, Tab leaves the tree.
  const [inside, setInside] = useState(false)
  const lastRow = useRef<HTMLElement | null>(null)

  return (
    <ul
      className="file-tree"
      tabIndex={inside || !tree.length ? -1 : 0}
      aria-label="Notes"
      onKeyDown={moveInTree}
      // A click beside the rows must not scroll to one.
      onMouseDown={(e) => { if (e.target === e.currentTarget) e.preventDefault() }}
      onFocus={({ target, currentTarget }) => {
        setInside(true)
        if (target !== currentTarget) lastRow.current = target
        else {
          const last = lastRow.current?.isConnected ? lastRow.current : null
          ;(last ?? currentTarget.querySelector<HTMLElement>('.tree-file.active') ??
            currentTarget.querySelector<HTMLElement>(ROW))?.focus()
        }
      }}
      onBlur={({ relatedTarget, currentTarget }) => {
        if (!currentTarget.contains(relatedTarget)) setInside(false)
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        onContextMenu?.({ kind: 'root' }, e.clientX, e.clientY)
      }}
    >
      {tree.map((node) => (
        <TreeItem
          key={node.type === 'folder' ? node.path : node.file.path}
          node={node}
          active={active}
          dirty={dirty}
          onOpen={onOpen}
          onContextMenu={onContextMenu}
          depth={0}
        />
      ))}
    </ul>
  )
}
