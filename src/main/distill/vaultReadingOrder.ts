import { targetResolver, type NoteAlias } from '../../shared/markdown/resolveTarget'
import type { GraphRows } from '../graph'

/** Keep linked notes close when packing extraction windows. Links only choose
 * reading order; the model still has to cite the text for a factual claim. */
export function orderedVaultPaths(
  paths: string[], triples: GraphRows['triples'], aliases?: readonly NoteAlias[]
): string[] {
  const sorted = [...new Set(paths)].sort()
  const neighbors = new Map(sorted.map(path => [path, new Set<string>()]))
  const resolve = targetResolver(sorted, aliases)
  for (const { source_file: from, relation, object } of triples) {
    if (relation !== 'links_to' || !neighbors.has(from)) continue
    const { id: to, ambiguous } = resolve(object, from)
    if (ambiguous || from === to || !neighbors.has(to)) continue
    neighbors.get(from)!.add(to)
    neighbors.get(to)!.add(from)
  }

  const order: string[] = []
  const visited = new Set<string>()
  for (const first of sorted) {
    if (visited.has(first)) continue
    const queue = [first]
    visited.add(first)
    for (let i = 0; i < queue.length; ++i) {
      const current = queue[i]
      order.push(current)
      for (const next of [...neighbors.get(current)!].sort()) {
        if (visited.has(next)) continue
        visited.add(next)
        queue.push(next)
      }
    }
  }
  return order
}
