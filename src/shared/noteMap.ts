import type { SyntaxNode } from '@lezer/common'
import { shownBlocks } from './markdown/codeBlocks'
import { editorText, noteParser } from './markdown/noteParser'
import { wikilinkTarget } from './markdown/wikilink'

/** The layouts, by the word a `map` block uses for each. */
const LAYOUTS = {
  force: 'force', tree: 'tree', routed: 'elk', radial: 'radial', groups: 'groups', blocks: 'blocks'
} as const
type LayoutWord = keyof typeof LAYOUTS
export type KeptLayout = (typeof LAYOUTS)[LayoutWord]

/**
 * How a block writes a name: `[[Ada]]` for a note, and plain words for a value, a
 * relationship or a folder. Words that would be misread stand in double quotes.
 */
export type WrittenName = string

/** A note moved by hand. `0, 0` is the middle of the map; x goes right and y down. */
export interface Placement {
  name: WrittenName
  x: number
  y: number
}

/** The arrangement a `map` block holds. What it leaves out is as on a plain map. */
export interface NoteMap {
  /** The note in the middle, or null for the whole vault. */
  note: WrittenName | null
  depth: number
  layout: KeptLayout
  source: boolean
  related: boolean
  /** The most notes a map of the whole vault shows. */
  show: number
  expand: WrittenName[]
  hideLinks: WrittenName[]
  hideNotes: WrittenName[]
  hideFolders: WrittenName[]
  placed: Placement[]
  pinned: Placement[]
}

export interface ReadMap extends NoteMap {
  /** Lines it could not read, by their text. The rest still holds. */
  unread: string[]
  /** Each `[[link]]` by its place in the text, for a rename to follow. */
  links: { from: number; to: number }[]
}

export const MOST_SHOWN = 200
export const PLAIN_MAP: NoteMap = {
  note: null, depth: 1, layout: 'force', source: false, related: true, show: MOST_SHOWN,
  expand: [], hideLinks: [], hideNotes: [], hideFolders: [], placed: [], pinned: []
}

const LISTS = { expand: 'expand', 'hide links': 'hideLinks', 'hide notes': 'hideNotes', 'hide folders': 'hideFolders' } as const
const POINTS = { place: 'placed', pin: 'pinned' } as const
/** Every line a block can have, in the order a new block has them. */
const KEYS = ['note', 'depth', 'layout', 'source', 'related', 'show', ...Object.keys(LISTS), ...Object.keys(POINTS)]

const isList = (key: string): key is keyof typeof LISTS => Object.hasOwn(LISTS, key)
const isPoint = (key: string): key is keyof typeof POINTS => Object.hasOwn(POINTS, key)

const LINE = new RegExp(`^(${KEYS.join('|').replaceAll(' ', '[ \\t]+')})[ \\t]*:(?!:)[ \\t]*(.*)$`, 'i')
const LINK = /^\[\[[^[\]]+\]\]$/
const NAME = /[ \t]*(\[\[[^[\]]+\]\]|"(?:[^"]|"")*"|[^\s,"[][^,]*)[ \t]*(,|$)/y
const POINT = /^(.*\S)[ \t]+(-?\d{1,7}(?:\.\d+)?)[ \t]*,[ \t]*(-?\d{1,7}(?:\.\d+)?)$/

/** The names in `a, [[b]], "c, d"`, each with its place, or null if one cannot be read. */
function readNames(text: string): { name: WrittenName; at: number }[] | null {
  const names: { name: WrittenName; at: number }[] = []
  NAME.lastIndex = 0
  for (;;) {
    const match = NAME.exec(text)
    if (!match) return null
    names.push({ name: match[1].trimEnd(), at: match.index + match[0].indexOf(match[1]) })
    if (!match[2]) return names
  }
}

/** What a written name says: the note a link names, or the words themselves. */
export function readName(name: WrittenName): { link: string } | { words: string } {
  if (LINK.test(name)) return { link: wikilinkTarget(name.slice(2, -2)) }
  return { words: name.startsWith('"') ? name.slice(1, -1).replaceAll('""', '"') : name }
}

/** Writes words so that they read back the same, or null when one line cannot hold them. */
export function writeName(words: string): WrittenName | null {
  if (!words || /[\r\n]/.test(words)) return null
  return /[,"[]|^\s|\s$/.test(words) ? `"${words.replaceAll('"', '""')}"` : words
}

type Line = { key: string; value: string; names: WrittenName[]; at: number[]; x: number; y: number }

/** Links are found as the rest of the app finds them, so one in code is not a link. */
function hasRealLinks(text: string, places: number[]): boolean {
  if (!places.length) return true
  const found = new Set<number>()
  noteParser.parse(text).iterate({ enter: (node) => { if (node.name === 'Wikilink') found.add(node.from) } })
  return places.every((at) => found.has(at))
}

/** One line of a block, or null when it cannot be read. */
function readLine(line: string): Line | null {
  const said = line.trim()
  const match = LINE.exec(said)
  if (!match) return null
  const key = match[1].toLowerCase().replace(/[ \t]+/g, ' ')
  const read: Line = { key, value: match[2].toLowerCase(), names: [], at: [], x: 0, y: 0 }
  if (key === 'depth') return /^[123]$/.test(read.value) ? read : null
  if (key === 'layout') return Object.hasOwn(LAYOUTS, read.value) ? read : null
  if (key === 'source' || key === 'related') return /^(?:on|off)$/.test(read.value) ? read : null
  if (key === 'show') return /^[1-9]\d{0,4}$/.test(read.value) ? read : null

  const point = isPoint(key) ? POINT.exec(match[2]) : null
  if (isPoint(key) && !point) return null
  const names = readNames(point ? point[1] : match[2])
  if (!names || (!isList(key) && names.length > 1)) return null
  const linked = names.filter(({ name }) => LINK.test(name))
  // A note is named by a link. A relationship or a folder is not.
  if ((key === 'note' || key === 'expand') && linked.length < names.length) return null
  if ((key === 'hide links' || key === 'hide folders') && linked.length) return null
  if (linked.some(({ name }) => !wikilinkTarget(name.slice(2, -2)))) return null
  const indent = line.length - line.trimStart().length
  const start = said.length - match[2].length
  if (!hasRealLinks(said, linked.map(({ at }) => start + at))) return null
  read.names = names.map(({ name }) => name)
  read.at = linked.map(({ at }) => indent + start + at)
  if (point) {
    read.x = Number(point[2])
    read.y = Number(point[3])
  }
  return read
}

/**
 * Read the text of a `map` block:
 *
 *     note: [[Ada Lovelace]]
 *     layout: radial
 *     hide links: cites, links_to
 *     place: [[Grace Hopper]] 120, -40
 *
 * This is the only reader. The card, the map, print and a rename all use it, so
 * they cannot disagree.
 */
export function readNoteMap(text: string): ReadMap {
  return readLines(text).map
}

/** `twice` holds the keys that have a later line, which says nothing now but would if the first went. */
function readLines(text: string): { map: ReadMap; lines: (Line | null)[]; twice: Set<string> } {
  const map: ReadMap = {
    ...PLAIN_MAP, expand: [], hideLinks: [], hideNotes: [], hideFolders: [], placed: [], pinned: [], unread: [], links: []
  }
  const used = new Set<string>()
  const twice = new Set<string>()
  let start = 0
  const lines = text.split('\n').map((line) => {
    let read = readLine(line)
    if (read) {
      // Of two lines that say different things about one thing, the first holds.
      const once = isList(read.key) ? null : isPoint(read.key) ? `${read.key} ${read.names[0]}` : read.key
      if (once !== null && used.has(once)) {
        twice.add(once)
        read = null
      }
      else if (once !== null) used.add(once)
    }
    if (read) {
      const { key, value, names, at, x, y } = read
      if (key === 'note') map.note = names[0]
      else if (key === 'depth') map.depth = Number(value)
      else if (key === 'layout') map.layout = LAYOUTS[value as LayoutWord]
      else if (key === 'source' || key === 'related') map[key] = value === 'on'
      else if (key === 'show') map.show = Number(value)
      else if (isList(key)) for (const name of names) map[LISTS[key]].push(name)
      else if (isPoint(key)) map[POINTS[key]].push({ name: names[0], x, y })
      for (const from of at) map.links.push({ from: start + from, to: start + line.indexOf(']]', from) + 2 })
    } else if (line.trim()) map.unread.push(line.trim())
    start += line.length + 1
    return read
  })
  return { map, lines, twice }
}

const round = (n: number): number => Math.round(n * 10) / 10 || 0

const layoutWord = (map: NoteMap): string => Object.entries(LAYOUTS).find(([, layout]) => layout === map.layout)![0]

/** What a line says that need not be there. */
const PLAIN_WORDS: Record<string, string> = {
  depth: String(PLAIN_MAP.depth), layout: layoutWord(PLAIN_MAP), source: 'off', related: 'on', show: String(PLAIN_MAP.show)
}

/** What `map` says on lines that a block can have only once. */
function singles(map: NoteMap): Map<string, string> {
  const all: [string, string | false | null][] = [
    ['note', map.note],
    ['depth', map.note !== null && map.depth !== PLAIN_MAP.depth && String(map.depth)],
    ['layout', map.layout !== PLAIN_MAP.layout && layoutWord(map)],
    ['source', map.source !== PLAIN_MAP.source && 'on'],
    ['related', map.related !== PLAIN_MAP.related && 'off'],
    ['show', map.note === null && map.show !== PLAIN_MAP.show && String(map.show)]
  ]
  return new Map(all.filter((entry): entry is [string, string] => !!entry[1]))
}

/**
 * The lines of a block that now has to say `next`. A line that already says it,
 * and one that could not be read, is given by its number and so stays as it is.
 * Another has the number of the line it replaces, or null when it is new.
 */
function changedLines(text: string, next: NoteMap): (number | { was: number | null; line: string })[] {
  const { lines, twice } = readLines(text)
  const single = singles(next)
  const lists = new Map(Object.entries(LISTS).map(([key, field]) => [key, new Set(next[field])]))
  const points = new Map(Object.entries(POINTS).map(([key, field]) =>
    [key, new Map(next[field].map(({ name, x, y }) => [name, [round(x), round(y)] as const]))]))
  // A name that is on some line already stays there, and new ones join the first line.
  const added = new Map([...lists].map(([key, names]) => {
    const written = new Set(lines.flatMap((line) => line?.key === key ? line.names : []))
    return [key, [...names].filter((name) => !written.has(name))]
  }))
  const out: ReturnType<typeof changedLines> = []

  lines.forEach((read, was) => {
    if (!read) {
      out.push(was)
      return
    }
    const { key } = read
    if (isList(key)) {
      const stay = read.names.filter((name) => lists.get(key)!.has(name))
      const names = stay.concat(added.get(key)!)
      if (names.length === read.names.length && stay.length === names.length) out.push(was)
      else if (names.length) out.push({ was, line: `${key}: ${names.join(', ')}` })
      added.set(key, [])
      return
    }
    if (isPoint(key)) {
      const [name] = read.names
      const point = points.get(key)!.get(name)
      points.get(key)!.delete(name)
      if (point && point[0] === round(read.x) && point[1] === round(read.y)) out.push(was)
      else if (point) out.push({ was, line: `${key}: ${name} ${point.join(', ')}` })
      return
    }
    // This one says nothing on such a map, and can again when the reader changes the card.
    if (key === (next.note === null ? 'depth' : 'show')) {
      out.push(was)
      return
    }
    const plain = PLAIN_WORDS[key]
    const value = single.get(key) ?? (read.value === plain || twice.has(key) ? plain : undefined)
    single.delete(key)
    if (value === (key === 'note' ? read.names[0] : read.value)) out.push(was)
    else if (value !== undefined) out.push({ was, line: `${key}: ${value}` })
  })

  const add = (line: string): number => out.push({ was: null, line })
  for (const [key, value] of single) add(`${key}: ${value}`)
  for (const [key, names] of added) if (names.length) add(`${key}: ${names.join(', ')}`)
  for (const [key, places] of points) for (const [name, point] of places) add(`${key}: ${name} ${point.join(', ')}`)
  return out
}

/** Whether the text of a block reads back as `map`. */
function saysMap(text: string, map: NoteMap): boolean {
  const said = (of: NoteMap): string => JSON.stringify([
    [...singles(of)],
    Object.values(LISTS).map((field) => [...new Set(of[field])].sort()),
    Object.values(POINTS).map((field) => of[field].map(({ name, x, y }) => `${name} ${round(x)}, ${round(y)}`).sort())
  ])
  return said(readNoteMap(text)) === said(map)
}

/** A new block that holds `map`, with only what differs from a plain map. Null if
 *  a name in it would make a line read as something else. */
export function writeNoteMap(map: NoteMap): string | null {
  const lines = changedLines('', map).flatMap((line) => typeof line === 'number' ? [] : [line.line])
  return saysMap(lines.join('\n'), map) ? ['```map', ...lines, '```'].join('\n') : null
}

/** Whether a code block that opens with this text after its marks is a map. */
const isMapInfo = (info: string): boolean => /^map(?:\s|$)/.test(info.trim())

/**
 * The whole lines inside a `map` block, and where they start, or null for any
 * other code block. A block without its closing marks runs to the end of the
 * note, so it stays code. Quote marks and indents become spaces, which keeps
 * every place in the text where it was.
 */
export function mapBlock(
  node: SyntaxNode, read: (from: number, to: number) => string
): { from: number; text: string } | null {
  const info = node.getChild('CodeInfo')
  const marks = node.getChildren('CodeMark')
  if (node.name !== 'FencedCode' || marks.length < 2 || !info || !isMapInfo(read(info.from, info.to))) return null
  let at = info.to
  let text = ''
  const blank = (to: number): void => { text += read(at, to).replace(/[^\r\n]/g, ' ') }
  for (const part of node.getChildren('CodeText')) {
    blank(part.from)
    text += read(part.from, part.to)
    at = part.to
  }
  blank(marks.at(-1)!.from)
  const first = text.indexOf('\n') + 1
  return { from: info.to + first, text: text.slice(first, Math.max(first, text.lastIndexOf('\n') + 1)) }
}

export interface MapBlock {
  /** Where in the file the block starts and ends, with its marks. */
  from: number
  to: number
  /** Its whole lines: where they are in the file, and what they say with `\n` line ends. */
  inside: { from: number; to: number; text: string }
}

/** Every `map` block that a note shows as a card. */
export function findMapBlocks(content: string): MapBlock[] {
  if (!/(?:`{3}|~{3})[^\S\r\n]*map/.test(content)) return []
  const { nodes, read, place } = shownBlocks(content)
  return nodes.flatMap((node) => {
    const inside = mapBlock(node, read)
    if (!inside) return []
    const { from, text } = inside
    return [{ from: place(node.from), to: place(node.to), inside: { from: place(from), to: place(from + text.length), text } }]
  })
}

/** Which block of a note a map was opened from. */
export interface MapSource {
  /** The whole note as it was then. */
  note: string
  /** The place of the block among the note's maps. */
  at: number
}

/**
 * `content` with the block of `source` changed to hold `next`, and nothing else
 * changed. `end` is where the block now ends. It writes nothing if it is not sure:
 * `changed` when the note's maps are not the ones it had, and `unfit` when the
 * block's own lines would make it another map than `next`.
 */
export function updateMapBlock(
  content: string, source: MapSource, next: NoteMap
): { content: string; source: MapSource; end: number } | 'changed' | 'unfit' {
  const textsOf = (note: string, blocks: MapBlock[]): string[] =>
    blocks.map(({ from, to }) => editorText(note.slice(from, to)).text.trimEnd())
  const blocks = findMapBlocks(content)
  const texts = textsOf(content, blocks)
  const before = textsOf(source.note, findMapBlocks(source.note))
  const { at } = source
  if (at >= before.length || texts.length !== before.length || texts.some((text, i) => text !== before[i])) return 'changed'
  // Of two maps with the same text, only the note around them can tell which is which.
  // One of them can be out of sight, such as in a comment.
  const [now, was] = [content, source.note].map((note) => editorText(note).text)
  if (now !== was && [now, was].some((note) => note.split(texts[at]).length > 2)) return 'changed'
  const { from, to, inside } = blocks[at]
  // The lines below are split and joined at `\n` alone.
  if (/\r(?!\n)/.test(content.slice(from, to))) return 'unfit'
  const real = content.slice(inside.from, inside.to).split('\n')
  const read = inside.text.split('\n')
  // After the last line ending there is nothing, or the closing marks.
  real.pop()
  read.pop()
  const margin = content.slice(Math.max(...['\n', '\r'].map((end) => content.lastIndexOf(end, from - 1))) + 1, from)
  const end = content.slice(from, inside.from).endsWith('\r\n') ? '\r' : ''
  const lines = changedLines(read.join('\n'), next).flatMap((line) => {
    // An empty block has no lines, but an empty text has one.
    if (typeof line === 'number') return real[line] ?? []
    if (line.was === null) return margin + line.line + end
    const said = read[line.was]
    const indent = said.length - said.trimStart().length
    return real[line.was].slice(0, indent) + line.line + (real[line.was].endsWith('\r') ? '\r' : '')
  })
  const after = content.slice(0, inside.from) + lines.map((line) => `${line}\n`).join('') +
    content.slice(inside.to)

  const written = findMapBlocks(after)
  if (written.length !== blocks.length || !saysMap(written[at].inside.text, next)) return 'unfit'
  return { content: after, source: { note: after, at }, end: written[at].to }
}
