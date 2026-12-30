import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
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
        tabIndex={0}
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
        tabIndex={0}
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

export function FileTree({ files, dirs, active, dirty, onOpen, onContextMenu }: FileTreeProps) {
  const tree = useMemo(() => buildFileTree(files, dirs ?? []), [files, dirs])

  return (
    <ul
      className="file-tree"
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
