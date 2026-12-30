import { useMemo, useState } from 'react'
import type { MapNode } from './map/parseMap'
import { parseMap } from './map/parseMap'

interface TreeNodeProps {
  node: MapNode
  onOpen: (t: string) => void
}

function MapLink({ label, className = '', onOpen }: { label: string; className?: string; onOpen: () => void }) {
  return (
    <span
      className={`${className} map-link`}
      role="link"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key !== 'Enter') return
        // Or the same key press also answers the question this can open.
        e.preventDefault()
        onOpen()
      }}
    >
      {label}
    </span>
  )
}

function TreeNode({ node, onOpen }: TreeNodeProps) {
  const [collapsed, setCollapsed] = useState(false)
  const hasChildren = node.children.length > 0

  return (
    <li className="map-node">
      {hasChildren ? (
        <span className="map-node-toggle" onClick={() => setCollapsed((c) => !c)}>
          {collapsed ? '▸' : '▾'}
        </span>
      ) : (
        <span className="map-node-toggle map-node-toggle-empty" />
      )}
      {node.target ? (
        <MapLink className="map-node-label" label={node.label} onOpen={() => onOpen(node.target!)} />
      ) : (
        <span className="map-node-label">{node.label}</span>
      )}
      {hasChildren && !collapsed && (
        <ul className="map-tree">
          {node.children.map((child, i) => (
            <TreeNode key={i} node={child} onOpen={onOpen} />
          ))}
        </ul>
      )}
    </li>
  )
}

interface MapViewProps {
  content: string
  onOpen: (target: string) => void
}

export function MapView({ content, onOpen }: MapViewProps) {
  const parsed = useMemo(() => parseMap(content), [content])

  return (
    <div className="map-view">
      {parsed.title && <h1 className="map-title">{parsed.title}</h1>}
      <ul className="map-tree">
        {parsed.nodes.map((node, i) => (
          <TreeNode key={i} node={node} onOpen={onOpen} />
        ))}
      </ul>
      {parsed.edges.length > 0 && (
        <div className="map-edges">
          <h2>Edges</h2>
          {parsed.edges.map((edge, i) => (
            <div key={i} className="map-edge">
              <MapLink label={edge.source} onOpen={() => onOpen(edge.source)} />
              <span className="map-edge-rel">{edge.relation}</span>
              <MapLink label={edge.target} onOpen={() => onOpen(edge.target)} />
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
