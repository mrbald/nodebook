import MarkdownIt from 'markdown-it'
import { linkable, linkText } from '@shared/markdown/linkText'
import type { targetResolver } from '@shared/markdown/resolveTarget'
import { readName, writeName, type NoteMap, type Placement, type ReadMap, type WrittenName } from '@shared/noteMap'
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

/** The relationships Nodebook adds to a map, by the words its key shows for them. */
export const RELATED = '~related'
/** Synthetic overlay relation joining two notes that share a name (main/graph.ts). */
export const SAME_NAME = 'same_name'
export const relLabel = (rel: string): string =>
  rel === RELATED ? '✨ related' : rel === SAME_NAME ? 'same name' : rel
const relationOf = (label: string): string => [RELATED, SAME_NAME].find((rel) => relLabel(rel) === label) ?? label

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
    // A graph asked for a note that is not there answers with the whole vault.
    expanded: new Set([...ids(map.expand)].filter((id) => !isMissing(id))),
    hiddenRels: new Set(map.hideLinks.map((name) => relationOf(wordsOf(name)))),
    hiddenNodes: ids(map.hideNotes),
    hiddenFolders: new Set(map.hideFolders.map(wordsOf)),
    dragged: places(map.placed),
    pinned: places(map.pinned)
  }
}

/**
 * The block for a map as it is now, in the note at `file`. `was` is the block it
 * was opened from, whose own names for its notes stay. `lost` counts the notes
 * and filters that no line can name. Null if that is the note in the middle.
 */
export function keepMap(kept: KeptMap, { file, root, resolve, was }: {
  file: string
  root: string
  resolve: ReturnType<typeof targetResolver>
  was?: NoteMap
}): { map: NoteMap; lost: number } | null {
  let lost = 0
  const known = new Map<string, WrittenName>()
  if (was) {
    const names = [was.note ?? [], was.expand, was.hideNotes, was.pinned.map(({ name }) => name), was.placed.map(({ name }) => name)].flat()
    for (const name of names) {
      const id = idOf(name, (target) => resolve(target, file).id)
      if (!known.has(id)) known.set(id, name)
    }
  }
  const nameOf = (id: string): WrittenName | null => {
    if (id.startsWith(VALUE)) return writeName(id.slice(VALUE.length))
    const missing = isMissing(id) ? id.slice(GHOST.length) : null
    const text = missing === null ? linkText(id, file, root, resolve)
      : linkable(missing) && resolve(missing, file).id === id ? missing : undefined
    return text && !/[\r\n]/.test(text) ? `[[${text}]]` : null
  }
  const named = <T>(entries: Iterable<T>, write: (entry: T) => WrittenName | null): { entry: T; name: WrittenName }[] =>
    [...entries].flatMap((entry) => {
      const name = write(entry)
      if (name === null) lost++
      return name === null ? [] : { entry, name }
    })
  const note = (id: string): WrittenName | null => known.get(id) ?? nameOf(id)
  const names = (ids: Iterable<string>, write = note): WrittenName[] => named(ids, write).map(({ name }) => name)
  const places = (points: Iterable<[string, Point]>): Placement[] =>
    named(points, ([id]) => note(id)).map(({ entry: [, { x, y }], name }) => ({ name, x: x - MAP_MIDDLE.x, y: y - MAP_MIDDLE.y }))
  const focus = kept.focus === null ? null : note(kept.focus)
  if (kept.focus !== null && focus === null) return null
  // The map could not open these, and the notes can come back.
  const missing = (was?.expand ?? []).map((name) => idOf(name, (target) => resolve(target, file).id)).filter(isMissing)
  return {
    map: {
      note: focus,
      depth: kept.depth,
      layout: kept.layout,
      source: kept.showSources,
      related: kept.showRelated,
      show: kept.cap,
      expand: names([...kept.expanded, ...new Set(missing)]),
      hideLinks: names(kept.hiddenRels, (rel) => writeName(relLabel(rel))),
      hideNotes: names(kept.hiddenNodes),
      hideFolders: names(kept.hiddenFolders, writeName),
      // A pinned note stands where it is pinned, wherever it was dragged before.
      placed: places([...kept.dragged].filter(([id]) => !kept.pinned.has(id))),
      pinned: places(kept.pinned)
    },
    lost
  }
}

const count = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? '' : 's'}`
/** More names than this would make a card a page. */
const MOST_NAMES = 10
const listed = (names: string[]): string =>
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
