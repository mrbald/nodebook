import { headerLength } from '../shared/markdown/noteHeader'
import { wikilinkTarget } from '../shared/markdown/wikilink'
import type { OutlineLink } from '../shared/types'

/**
 * Reading a `.map.md` outline by line, and adding notes to one. Pure. The rules
 * are those of the map view's `parseMap`: indentation is containment, a tab is
 * two spaces, a heading starts again, and `## Edges` holds relationships. A first
 * `#` heading above every item is the title, whatever it says.
 *
 * Adding only ever inserts lines, so everything the reader wrote stays exactly
 * as it is.
 */

const MAX_LINKS = 20
const MORE = 'More'
/** How a relationship without a name of its own reads. */
export const PLAIN_LINK = 'links to'
const HEADING = /^(#{1,6})\s+(.*)$/
const BULLET = /^(\s*)([-*+])\s+(.*)$/

interface Bullet {
  /** Leading whitespace as written, and how wide the map view takes it to be. */
  space: string
  indent: number
  marker: string
  text: string
  targets: string[]
  parent: Bullet | null
  lastChild: Bullet | null
  /** The last line of everything under this bullet. */
  end: number
}

interface Outline {
  lines: { start: number; text: string }[]
  bullets: Bullet[]
  /** Where the relationships start, and the line to add another one after. */
  edgesHeading: number | null
  lastEdge: number
  edgeMarker: string
  edges: [string, string][]
}

const targetsOf = (text: string): string[] =>
  [...text.matchAll(/\[\[([^\]]+?)\]\]/g)].map((match) => wikilinkTarget(match[1])).filter(Boolean)

function readOutline(content: string): Outline {
  const outline: Outline = {
    lines: [], bullets: [], edgesHeading: null, lastEdge: 0, edgeMarker: '-', edges: []
  }
  const header = headerLength(content)
  let open: Bullet[] = []
  let titled = false
  let inEdges = false
  let attached = false // whether text here still belongs to the last bullet
  for (let start = 0, line = 0; start < content.length; line++) {
    const newline = content.indexOf('\n', start)
    const next = newline < 0 ? content.length : newline + 1
    const text = content.slice(start, next).replace(/\r?\n$/, '')
    outline.lines.push({ start, text })
    const inHeader = start < header
    start = next
    if (inHeader) continue

    const heading = HEADING.exec(text)
    if (heading) {
      open = []
      attached = false
      const first: boolean = heading[1].length === 1 && !titled
      titled ||= first
      inEdges = /^edges$/i.test(heading[2].trim()) && !(first && !outline.bullets.length)
      if (inEdges && outline.edgesHeading === null) {
        outline.edgesHeading = line
        outline.lastEdge = line
      }
      continue
    }
    const match = BULLET.exec(text)
    if (inEdges) {
      if (!match) continue
      outline.lastEdge = line
      outline.edgeMarker = match[2]
      const [from, to] = targetsOf(match[3])
      if (from && to) outline.edges.push([from, to])
      continue
    }
    if (!match) {
      if (!text.trim()) continue
      // Text right under a bullet, or indented below it, is part of it.
      if (attached && (/^\s/.test(text) || outline.lines[line - 1]?.text.trim())) {
        for (const bullet of open) bullet.end = line
      } else attached = false
      continue
    }
    const space = match[1].replace(/\uFEFF/g, '')
    const indent = space.replace(/\t/g, '  ').length
    open = open.filter((bullet) => bullet.indent < indent)
    const bullet: Bullet = {
      space, indent, marker: match[2], text: match[3].trim(), targets: targetsOf(match[3]),
      parent: open.at(-1) ?? null, lastChild: null, end: line
    }
    if (bullet.parent) bullet.parent.lastChild = bullet
    open.push(bullet)
    for (const above of open) above.end = line
    outline.bullets.push(bullet)
    attached = true
  }
  return outline
}

/** Every note an outline names in its bullets, as link targets. */
export function outlineTargets(content: string): string[] {
  return readOutline(content).bullets.flatMap(({ targets }) => targets)
}

export interface OutlineAdditions {
  /** Ticked notes in tree order, so a note comes after the one above it. */
  notes: { path: string; parent: string | null }[]
  links: OutlineLink[]
  /** Heading for an outline that starts empty. */
  title: string
  /** The note a link in this outline reaches, if any. */
  note: (target: string) => string | undefined
  /** The link text that reaches a note from this outline, if any does. */
  link: (path: string) => string | undefined
}

/** Add notes to an outline's text. A note goes under its parent if the outline
 * has it, else under a last bullet called More. */
export function addToOutline(
  content: string, { notes, links, title, note, link }: OutlineAdditions
): { text: string; added: number; skipped: string[] } {
  const outline = readOutline(content)
  const { lines, bullets } = outline
  const eol = /\r?\n/.exec(content)?.[0] ?? '\n'
  const nested = bullets.find(({ space, parent }) => parent && space.startsWith(parent.space))
  const unit = nested ? nested.space.slice(nested.parent!.space.length) : '  '

  const bulletOf = new Map<string, Bullet>()
  // The map view opens a bullet's first link, so that bullet is the note's place.
  for (const first of [true, false]) {
    for (const bullet of bullets) {
      for (const target of first ? bullet.targets.slice(0, 1) : bullet.targets) {
        const path = note(target)
        if (path && !bulletOf.has(path)) bulletOf.set(path, bullet)
      }
    }
  }

  // Decide where each note goes before writing any of them.
  const texts = new Map<string, string>()
  const under = new Map<string, string[]>()
  const top: string[] = []
  const loose: string[] = []
  const skipped: string[] = []
  for (const { path, parent } of notes) {
    if (bulletOf.has(path) || texts.has(path)) continue
    const text = link(path)
    if (text === undefined) {
      skipped.push(path)
      continue
    }
    texts.set(path, text)
    if (parent !== null && (bulletOf.has(parent) || texts.has(parent)) && parent !== path) {
      const siblings = under.get(parent)
      if (siblings) siblings.push(path)
      else under.set(parent, [path])
    } else if (parent === null && !bullets.length) top.push(path)
    else loose.push(path)
  }
  if (!texts.size) return { text: content, added: 0, skipped }

  const write = (paths: string[], space: string, marker: string): string[] => paths.flatMap((path) => [
    `${space}${marker} [[${texts.get(path)}]]`,
    ...write(under.get(path) ?? [], space + unit, marker)
  ])
  const insertions: { at: number; depth: number; text: string }[] = []
  /** Add whole lines after a line. Without a final newline there is still none. */
  const insert = (line: number, added: string[], depth = -1): void => {
    const at = lines[line + 1]?.start ?? content.length
    const unfinished = at === content.length && content !== '' && !content.endsWith('\n')
    insertions.push({ at, depth, text: added.map((text) => unfinished ? eol + text : text + eol).join('') })
  }
  const insertUnder = (bullet: Bullet, paths: string[]): void => {
    const { space, marker } = bullet.lastChild ?? { space: bullet.space + unit, marker: bullet.marker }
    insert(bullet.end, write(paths, space, marker), bullet.indent)
  }

  // Several of a bullet's links can be parents, and they share one place.
  const byBullet = new Map<Bullet, string[]>()
  for (const [parent, paths] of under) {
    const bullet = bulletOf.get(parent)
    if (bullet) byBullet.set(bullet, [...(byBullet.get(bullet) ?? []), ...paths])
  }
  const roots = bullets.filter(({ parent }) => !parent)
  const more = roots.filter(({ text }) => text === MORE).at(-1)
  if (more && loose.length) byBullet.set(more, [...(byBullet.get(more) ?? []), ...loose])
  for (const [bullet, paths] of byBullet) insertUnder(bullet, paths)

  const blankAfter = (line: number): boolean => line < 0 || !lines[line].text.trim()
  const last = roots.at(-1)
  if (last) {
    if (loose.length && !more) {
      insert(last.end, [`${last.space}${last.marker} ${MORE}`, ...write(loose, last.space + unit, last.marker)])
    }
  } else {
    const tree = write(top, '', '-')
    if (loose.length) tree.push(`- ${MORE}`, ...write(loose, unit, '-'))
    const line = (outline.edgesHeading ?? lines.length) - 1
    insert(line, [
      ...(content ? [] : [`# ${title}`, '']),
      ...(blankAfter(line) ? [] : ['']),
      ...tree,
      ...(outline.edgesHeading === null ? [] : [''])
    ])
  }

  const pair = (a: string, b: string): string => JSON.stringify(a < b ? [a, b] : [b, a])
  const related = new Set(outline.edges.map(([from, to]) => pair(note(from) ?? '', note(to) ?? '')))
  const marker = outline.edgeMarker
  const written: string[] = []
  for (const { from, relation, to } of links) {
    if (written.length === MAX_LINKS) break
    const present = (path: string): boolean => texts.has(path) || bulletOf.has(path)
    if ((!texts.has(from) && !texts.has(to)) || !present(from) || !present(to) || related.has(pair(from, to))) continue
    const [a, b] = [texts.get(from) ?? link(from), texts.get(to) ?? link(to)]
    if (a === undefined || b === undefined) continue
    related.add(pair(from, to))
    written.push(`${marker} [[${a}]] ${relation} [[${b}]]`)
  }
  if (written.length && outline.edgesHeading !== null) insert(outline.lastEdge, written)
  else if (written.length) {
    const blank = last && blankAfter(lines.length - 1)
    insert(lines.length - 1, [...(blank ? [] : ['']), '## Edges', '', ...written])
  }

  // At one place, notes under a deeper bullet come first, or they would move
  // to a new parent. Sorting is stable, so the rest keep the order made above.
  insertions.sort((a, b) => a.at - b.at || b.depth - a.depth)
  let text = ''
  let from = 0
  for (const insertion of insertions) {
    text += content.slice(from, insertion.at) + insertion.text
    from = insertion.at
  }
  return { text: text + content.slice(from), added: texts.size, skipped }
}
