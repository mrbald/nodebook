import MarkdownIt from 'markdown-it'
import { linkable, linkText } from '@shared/markdown/linkText'
import type { targetResolver } from '@shared/markdown/resolveTarget'
import { PLAIN_MAP, readName, writeName, type NoteMap, type Placement, type ReadMap, type WrittenName } from '@shared/noteMap'
import { layoutName, type MapLayout } from './graph/mapLayoutPreference'
import type { Point } from './graph/layout'

/**
 * Between a `map` block, which names notes as a reader does, and the map on
 * screen, which knows them by id.
 */

const { escapeHtml } = new MarkdownIt().utils

/** How the reader arranged a map, as the map itself holds it. */
export interface MapArrangement {
  depth: number
  layout: MapLayout
  showSources: boolean
  showRelated: boolean
  /** The most notes a map of the whole vault shows. */
  cap: number
  expanded: ReadonlySet<string>
  hiddenRels: ReadonlySet<string>
  hiddenNodes: ReadonlySet<string>
  hiddenFolders: ReadonlySet<string>
  dragged: ReadonlyMap<string, Point>
  pinned: ReadonlyMap<string, Point>
}

/** A map to open again: its middle note, or null for the whole vault. */
export interface KeptMap extends MapArrangement {
  focus: string | null
}

/** The links Nodebook itself adds to a map, by the words its key shows for them. */
export const RELATED = '~related'
/** Synthetic overlay relation joining two notes that share a name (main/graph.ts). */
export const SAME_NAME = 'same_name'
export const relLabel = (rel: string): string =>
  rel === RELATED ? '✨ related' : rel === SAME_NAME ? 'same name' : rel

/** A link type in a block. A relationship has the name its field has in a note.
 *  Suggested links have no field, so they go by their label, which no field can
 *  have. `same_name` links are only on maps of a book, which no note can keep. */
const writeRelation = (rel: string): WrittenName | null => writeName(rel === RELATED ? relLabel(rel) : rel)
const relationOf = (name: WrittenName): string => {
  const words = wordsOf(name)
  return words === relLabel(RELATED) ? RELATED : words
}

/** The middle of the space every layout fills. Places are kept from there. */
export const MAP_MIDDLE: Point = { x: 400, y: 300 }

const VALUE = 'value:'
const GHOST = 'ghost:'
const isMissing = (id: string): boolean => id.startsWith(GHOST)

/** Finds the id of the note a link names, read from the note that holds the block. */
export type ResolveLink = (target: string) => string

const idOf = (name: WrittenName, resolve: ResolveLink): string => {
  const said = readName(name)
  return 'link' in said ? resolve(said.link) : VALUE + said.words
}

const wordsOf = (name: WrittenName): string => {
  const said = readName(name)
  return 'link' in said ? said.link : said.words
}

export function openKeptMap(map: NoteMap, resolve: ResolveLink): KeptMap {
  const ids = (names: WrittenName[]): Set<string> => new Set(names.map((name) => idOf(name, resolve)))
  const places = (all: Placement[]): Map<string, Point> => {
    const points = new Map<string, Point>()
    for (const { name, x, y } of all) {
      const id = idOf(name, resolve)
      // Two links can name one note. As in the block, the first holds.
      if (!points.has(id)) points.set(id, { x: MAP_MIDDLE.x + x, y: MAP_MIDDLE.y + y })
    }
    return points
  }
  return {
    focus: map.note === null ? null : idOf(map.note, resolve),
    depth: map.depth,
    layout: map.layout,
    showSources: map.source,
    showRelated: map.related,
    cap: map.show,
    // The card already names the notes that are gone.
    expanded: new Set([...ids(map.expand)].filter((id) => !isMissing(id))),
    hiddenRels: new Set(map.hideLinks.map(relationOf)),
    hiddenNodes: ids(map.hideNotes),
    hiddenFolders: new Set(map.hideFolders.map(wordsOf)),
    dragged: places(map.placed),
    pinned: places(map.pinned)
  }
}

/**
 * The block for a map as it is now, in the note at `file`. `was` is the block it
 * was opened from. Each name on its lines stays there as the reader wrote it, as
 * long as the map still has what it names. `lost` counts the notes and filters that
 * no line can name. Null if that is the note in the middle.
 */
export function keepMap(kept: KeptMap, { file, root, resolve, was = PLAIN_MAP }: {
  file: string
  root: string
  resolve: ReturnType<typeof targetResolver>
  was?: NoteMap
}): { map: NoteMap; lost: number } | null {
  let lost = 0
  const id = (name: WrittenName): string => idOf(name, (target) => resolve(target, file).id)
  // An alias on another line can name a note that no path can.
  const known = new Map([was.note ?? [], was.expand, was.hideNotes, [...was.placed, ...was.pinned].map(({ name }) => name)]
    .flat().map((name) => [id(name), name]))
  const nameOf = (id: string): WrittenName | null => {
    if (id.startsWith(VALUE)) return writeName(id.slice(VALUE.length))
    const missing = isMissing(id) ? id.slice(GHOST.length) : null
    const text = missing === null ? linkText(id, file, root, resolve)
      : linkable(missing) && resolve(missing, file).id === id ? missing : undefined
    return text && !/[\r\n]/.test(text) ? `[[${text}]]` : known.get(id) ?? null
  }
  /** What `before` has of `wanted`, and then a line's name for each of the others. */
  const names = <T>(
    wanted: Iterable<string>, before: T[], idIn: (entry: T) => string, write: (id: string) => T | null
  ): T[] => {
    const left = new Set(wanted)
    const stay = before.filter((entry) => left.has(idIn(entry)))
    for (const entry of stay) left.delete(idIn(entry))
    const added = [...left].flatMap((id) => write(id) ?? [])
    lost += left.size - added.length
    return [...stay, ...added]
  }
  const places = (points: ReadonlyMap<string, Point>, before: Placement[], elsewhere: Placement[]): Placement[] => {
    const at = (id: string): { x: number; y: number } => {
      const { x, y } = points.get(id)!
      return { x: x - MAP_MIDDLE.x, y: y - MAP_MIDDLE.y }
    }
    // Pinning a note that was moved takes its name from the other line.
    const other = new Map(elsewhere.map(({ name }) => [id(name), name]))
    const moved = new Set<string>()
    return names(points.keys(), before, ({ name }) => id(name), (id) => {
      const name = other.get(id) ?? nameOf(id)
      return name === null ? null : { name, ...at(id) }
    }).map((entry) => {
      // Two links can name one note. The first line has its place.
      if (moved.has(id(entry.name))) return entry
      moved.add(id(entry.name))
      return { name: entry.name, ...at(id(entry.name)) }
    })
  }
  const note = kept.focus === null ? null : was.note !== null && id(was.note) === kept.focus ? was.note : nameOf(kept.focus)
  if (kept.focus !== null && note === null) return null
  // The map could not open an expansion that is missing, and the note can come back.
  const expanded = [...kept.expanded, ...was.expand.map(id).filter(isMissing)]
  // A pinned note stands where it is pinned, wherever it was dragged before. A card
  // that said both still does.
  const [wasPlaced, wasPinned] = [was.placed, was.pinned].map((lines) => new Set(lines.map(({ name }) => id(name))))
  const dragged = new Map([...kept.dragged].filter(([id]) => !kept.pinned.has(id) || (wasPlaced.has(id) && wasPinned.has(id))))
  const map: NoteMap = {
    note,
    depth: kept.depth,
    layout: kept.layout,
    source: kept.showSources,
    related: kept.showRelated,
    show: kept.cap,
    expand: names(expanded, was.expand, id, nameOf),
    hideLinks: names(kept.hiddenRels, was.hideLinks, relationOf, writeRelation),
    hideNotes: names(kept.hiddenNodes, was.hideNotes, id, nameOf),
    hideFolders: names(kept.hiddenFolders, was.hideFolders, wordsOf, writeName),
    placed: places(dragged, was.placed, was.pinned),
    pinned: places(kept.pinned, was.pinned, was.placed)
  }
  return { map, lost }
}

const count = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? '' : 's'}`
/** More names than this would make a card a page. */
const MOST_NAMES = 10
export const listed = (names: string[]): string =>
  names.slice(0, MOST_NAMES).join(', ') + (names.length > MOST_NAMES ? ` and ${names.length - MOST_NAMES} more` : '')

/** What a map holds, in words: the same on the card and on paper. */
export function mapWords(map: NoteMap): { title: string; details: string } {
  const details = [
    map.note !== null && `depth ${map.depth}`,
    `${layoutName(map.layout)} layout`,
    map.note === null && map.show !== 200 && `up to ${map.show} notes`,
    map.source && 'sources shown',
    !map.related && 'related notes off',
    map.expand.length && `${count(map.expand.length, 'note')} expanded`,
    map.hideLinks.length && `hidden link types: ${listed(map.hideLinks.map(wordsOf))}`,
    map.hideNotes.length && `${count(map.hideNotes.length, 'note')} hidden`,
    map.hideFolders.length && `hidden folders: ${listed(map.hideFolders.map(wordsOf))}`,
    map.placed.length && `${count(map.placed.length, 'note')} moved`,
    map.pinned.length && `${count(map.pinned.length, 'note')} pinned`
  ].filter(Boolean).join(' · ')
  return {
    title: map.note === null ? 'Map of the whole vault' : `Map of ${wordsOf(map.note).split(/[/\\]/).pop()!.replace(/\.md$/i, '')}`,
    details: details[0].toUpperCase() + details.slice(1)
  }
}

/** A `map` block as a card. Every word that comes from a note is escaped. */
export function mapCardHtml(map: ReadMap, resolve: ResolveLink): string {
  const { title, details } = mapWords(map)
  const isGone = (name: WrittenName): boolean => isMissing(idOf(name, resolve))
  const names = [map.expand, map.hideNotes, map.placed.map(({ name }) => name), map.pinned.map(({ name }) => name)].flat()
  const missing = [...new Set(names.filter(isGone).map(wordsOf))]
  const say = (text: string): string => `<p class="note-map-message">${text}</p>`
  const lost = map.note !== null && isGone(map.note)
  return [
    `<p class="note-map-title">${escapeHtml(title)}</p>`,
    `<p class="note-map-details">${escapeHtml(details)}</p>`,
    lost && say(`This map cannot open, because no note is called ${escapeHtml(wordsOf(map.note!))}.`),
    missing.length && say(`No note has ${missing.length === 1 ? 'this name' : 'these names'}: ${escapeHtml(listed(missing))}`),
    map.unread.length && say(`This map cannot read ${map.unread.length > 1 ? 'these lines' : 'this line'}: ` +
      map.unread.slice(0, MOST_NAMES).map((line) => `<code>${escapeHtml(line)}</code>`).join(', ') +
      (map.unread.length > MOST_NAMES ? ` and ${map.unread.length - MOST_NAMES} more` : '')),
    !lost && '<button type="button" class="note-map-open">Open map</button>'
  ].filter(Boolean).join('')
}

/** A `map` block on paper: one line. */
export function mapLineHtml(map: NoteMap): string {
  const { title, details } = mapWords(map)
  return `<p class="note-map-line">${escapeHtml(`${title}. ${details}.`)}</p>\n`
}
