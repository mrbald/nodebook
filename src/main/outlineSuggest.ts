import type { OutlineNote, OutlineSuggestion } from '../shared/types'
import { MAX_THEMES } from './distill/themes'
import type { GraphRows } from './graph'
import { outlineTargets, PLAIN_LINK } from './outlineText'
import { relateNotes, themeGroups } from './vaultThemes'

const CHILDREN = 7
const LEVELS = 3
const CENTRES = 12
/** A similar note counts as this many links away. So a real path as short as
 *  the tree shows wins over similarity, and a longer one does not. */
const SIMILAR_STEP = LEVELS - 1

interface Join {
  weight: number
  linked: boolean
}

export interface SuggestOptions {
  /** A note to start from. A converted book starts from its themes. */
  centre?: string
  /** The outline to complete. Without a centre, the tree starts at its notes. */
  outline?: { path: string; text: string }
  /** Notes to list more children of, once per extra helping. `''` is the top. */
  more?: string[]
}

/** Suggest what an outline is missing: a tree of notes, each under its strongest
 * neighbour nearer the start, and the links that tree leaves out. Pure, and the
 * same every time for the same notes. */
export function suggestOutline(
  root: string,
  rows: GraphRows,
  vectors: ReadonlyMap<string, Float32Array>,
  { centre, outline, more = [] }: SuggestOptions
): OutlineSuggestion {
  const related = relateNotes(root, rows, vectors)
  const { eligible, notes, positions, documents, resolve, canon, links, edges } = related
  const at = (path: string): number | undefined => positions.get(canon(path))
  // `same_as` can fold a theme into a converted document, which is never offered.
  const ofKind = (wanted: string): Set<number | undefined> => new Set(
    eligible.filter(({ path, kind }) => kind === wanted && !documents.has(canon(path))).map(({ path }) => at(path)))
  const [isTheme, isOwn] = [ofKind('theme'), ofKind('note')]
  const known = new Set((outline ? outlineTargets(outline.text) : []).flatMap((target) => {
    const { id, sharedAlias } = resolve(target, outline!.path)
    return sharedAlias ? [] : at(id) ?? []
  }))

  const joins = edges.map((near, note) => {
    const all = new Map<number, Join>()
    for (const [other, { weight }] of near) all.set(other, { weight, linked: links[note].has(other) })
    for (const [other, { hub, weight }] of links[note]) {
      if (hub) all.set(other, { weight: weight + (near.get(other)?.weight ?? 0), linked: true })
    }
    return all
  })
  /** Any link beats similarity alone. Then the heavier evidence wins. */
  const stronger = (a: Join, b: Join): number => Number(b.linked) - Number(a.linked) || b.weight - a.weight

  const total = links.map((near) => [...near.values()].reduce((sum, { weight }) => sum + weight, 0))
  const byConnections = (a: number, b: number): number =>
    links[b].size - links[a].size || total[b] - total[a] || a - b
  /** The best-connected note of every linked cluster `from` does not reach. */
  const clusterRoots = (candidates: number[], from: number[]): number[] => {
    const reached = new Set<number>()
    const reach = (start: number): void => {
      const queue = [start]
      reached.add(start)
      for (const note of queue) {
        for (const other of links[note].keys()) {
          if (reached.has(other)) continue
          reached.add(other)
          queue.push(other)
        }
      }
    }
    for (const note of from) if (!reached.has(note)) reach(note)
    return candidates.filter((note) => links[note].size).sort(byConnections).filter((note) => {
      if (reached.has(note)) return false
      reach(note)
      return true
    })
  }

  const startingNotes = (): number[] => {
    if (centre !== undefined) {
      const start = at(centre)
      if (start === undefined) return []
      if (!documents.has(notes[start].path)) return [start]
      const fromBook = [...new Set(rows.triples.flatMap(({ relation, object, source_file, plain }) =>
        relation === 'source' && !plain && at(resolve(object, source_file).id) === start ? at(source_file) ?? [] : []))]
      const themes = fromBook.filter((note) => isTheme.has(note)).sort(byConnections)
      return themes.length ? themes : clusterRoots(fromBook, [])
    }
    if (known.size) return [...known]
    // A distilled book names its own themes, which read better than groups
    // worked out from its links. Groups are for the notes a reader wrote.
    const all = notes.map((_, note) => note)
    const themes = all.filter((note) => isTheme.has(note)).sort(byConnections)
    const groups = themeGroups(related).flatMap((group) => {
      if (!themes.length) return group[0]
      const own = group.filter((note) => isOwn.has(note))
      return own.length * 2 > group.length ? own[0] : []
    })
    const tops = [...groups, ...themes]
    return [...tops, ...clusterRoots(all, tops)]
  }

  // Distance from the start, nearest first.
  const starts = startingNotes()
  const distance = new Array<number>(notes.length).fill(Infinity)
  const rings: number[][] = [starts]
  for (const note of starts) distance[note] = 0
  for (let d = 0; d < rings.length; d++) {
    for (const note of rings[d] ?? []) {
      if (distance[note] !== d) continue
      for (const [other, { linked }] of joins[note]) {
        const next = d + (linked ? 1 : SIMILAR_STEP)
        if (next >= distance[other]) continue
        distance[other] = next
        ;(rings[next] ??= []).push(other)
      }
    }
  }

  const parents = new Map<number, number>()
  const children = new Map<number, number[]>()
  const nearestFirst = notes.map((_, note) => note).filter((note) => distance[note] < Infinity)
    .sort((a, b) => distance[a] - distance[b] || a - b)
  for (const note of nearestFirst) {
    if (distance[note] === 0) continue
    const [parent] = [...joins[note]]
      .filter(([other, { linked }]) => distance[other] + (linked ? 1 : SIMILAR_STEP) === distance[note])
      .sort((a, b) => stronger(a[1], b[1]) || a[0] - b[0])[0]
    parents.set(note, parent)
    const siblings = children.get(parent)
    if (siblings) siblings.push(note)
    else children.set(parent, [note])
  }
  // How many new notes each branch holds. A known note without any is left out.
  const adds = notes.map((_, note) => Number(!known.has(note)))
  for (const note of nearestFirst.reverse()) {
    const parent = parents.get(note)
    if (parent !== undefined) adds[parent] += adds[note]
  }

  // Completing an outline looks one link past it. Three levels under each note
  // of a long outline would tick far more than a reader can check.
  const levels = centre === undefined && known.size ? 2 : LEVELS
  const helpings = new Map<string, number>()
  for (const path of more) helpings.set(path, (helpings.get(path) ?? 0) + 1)
  const listed = new Set<number>()
  /** New notes up to the limit, and every known note that leads to new ones. */
  const list = (candidates: number[], path: string, level: number, ticked: boolean): Pick<OutlineNote, 'children' | 'more'> => {
    let room = CHILDREN * ((level <= levels ? 1 : 0) + (helpings.get(path) ?? 0))
    // The first level should name all the themes of a book.
    if (level === 1) room = Math.max(room, MAX_THEMES + room - CHILDREN)
    const shown = candidates.filter((note) => adds[note] && (known.has(note) ? room > 0 : room-- > 0))
    return {
      children: shown.map((note) => {
        const parent = parents.get(note)
        const isKnown = known.has(note)
        const similar = parent !== undefined && !joins[note].get(parent)!.linked
        const tick = ticked && !similar
        if (!isKnown) listed.add(note)
        const beneath = (children.get(note) ?? [])
          .sort((a, b) => stronger(joins[note].get(a)!, joins[note].get(b)!) || byConnections(a, b))
        const { path, title } = notes[note]
        return {
          path, title,
          ...(isKnown ? { known: true as const } : {}),
          ...(similar ? { similar: true as const } : {}),
          ticked: tick && !isKnown,
          ...list(beneath, path, level + 1, tick)
        }
      }),
      more: candidates.filter((note) => adds[note]).length - shown.length
    }
  }
  // Across a whole vault, the largest branches come first, whether they are a
  // book's themes or the reader's own notes.
  const wholeVault = centre === undefined && !known.size
  const top = list(wholeVault ? [...starts].sort((a, b) => adds[b] - adds[a] || a - b) : starts, '', 1, true)

  const crossing = [...listed].flatMap((note) => [...links[note]].filter(([other]) =>
    (known.has(other) || (listed.has(other) && note < other)) &&
    parents.get(note) !== other && !(parents.get(other) === note && !known.has(other))
  ).map(([other, link]) => ({ link, a: Math.min(note, other), b: Math.max(note, other) })))
    .sort((x, y) => y.link.weight - x.link.weight || x.a - y.a || x.b - y.b)

  return {
    notes: top.children,
    more: top.more,
    links: crossing.map(({ link, a, b }) => ({
      from: notes[link.from].path,
      relation: link.relation || PLAIN_LINK,
      to: notes[link.from === a ? b : a].path
    })),
    centres: notes.map((_, note) => note).filter((note) => links[note].size)
      .sort(byConnections).slice(0, CENTRES).map((note) => ({ path: notes[note].path, title: notes[note].title }))
  }
}
