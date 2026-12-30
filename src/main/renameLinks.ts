import { targetResolver, type NoteAlias } from '../shared/markdown/resolveTarget'
import { listBlockText, readNoteList } from '../shared/noteList'
import { headerLength } from '../shared/markdown/noteHeader'
import { noteParser } from '../shared/markdown/noteParser'
import { wikilinkHeading, wikilinkTarget } from '../shared/markdown/wikilink'
import { frontmatterKind } from './harvest'

/**
 * Which links a rename has to rewrite, and to what. Pure: the caller supplies
 * the paths, the moves and each note's text, and does the reading and writing.
 *
 * The same text can name different notes in different folders, so every link is
 * decided on its own: what did it resolve to before, and does it still resolve
 * to that note afterwards? If not, it gets the shortest text that does. This
 * covers links to the renamed note as well as links to other notes whose name
 * the rename made ambiguous.
 */

/** One note's rewrite. `path` is where the note is AFTER the rename. */
export interface LinkEdit {
  path: string
  before: string
  after: string
  links: number
}

export interface Site {
  from: number
  to: number
  /** Empty for a link to a heading in the same note. */
  target: string
  /** `source` is the plain header line citations use. `member` is a theme
   *  note's plain-text bullet. */
  kind: 'link' | 'source' | 'member'
  quote?: string
  /** The words after `#` as written, which is how the editor looks them up. */
  heading?: { from: number; to: number; text: string }
}

/** In a note Nodebook generated: values copied from a source, or bookkeeping. */
const LITERAL_KEY = /^(?:quote|where|document|hash|span|chunk|kind|vault-[\w-]+)$/

/** The quote a YAML scalar has open at the end of `text`, if any. */
function openQuote(text: string): string {
  let quote = ''
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quote === '"' && c === '\\') i++
    else if (quote === "'" && c === "'" && text[i + 1] === "'") i++
    else if (quote) quote = c === quote ? '' : quote
    else if ((c === '"' || c === "'") && (i === 0 || /[\s,[]/.test(text[i - 1]))) quote = c
  }
  return quote
}

const unescapeYaml = (text: string, quote: string): string =>
  quote === '"' ? text.replace(/\\(["\\])/g, '$1') : quote === "'" ? text.replaceAll("''", "'") : text

export const escapeYaml = (text: string, quote: string): string =>
  quote === '"' ? text.replace(/["\\]/g, '\\$&') : quote === "'" ? text.replaceAll("'", "''") : text

export const isMap = (path: string): boolean => /\.map\.md$/i.test(path)

export function linkSite(content: string, from: number, to: number, quote = ''): Site | null {
  const inner = content.slice(from + 2, to - 2)
  const raw = inner.split(/\\?\||#/, 1)[0]
  const text = raw.trim()
  const words = wikilinkHeading(inner)
  if (!text && !words) return null
  const start = from + 2 + raw.length - raw.trimStart().length
  const site: Site = { from: start, to: start + text.length, target: unescapeYaml(text, quote), kind: 'link', quote }
  if (words) {
    const at = content.indexOf(words, from + 2 + raw.length + 1)
    site.heading = { from: at, to: at + words.length, text: words }
  }
  return site
}

export function headerSites(content: string): Site[] {
  const header = content.slice(0, headerLength(content))
  const cited = frontmatterKind(content) !== 'note' || /^cite:/m.test(header)
  const sites: Site[] = []
  let literal = -1 // column of the literal key whose nested lines we are inside
  let offset = 0
  for (const line of header.split('\n')) {
    const start = offset
    offset += line.length + 1
    if (!line.trim() || (literal >= 0 && line.search(/\S/) > literal)) continue
    literal = -1
    const field = /^(\s*(?:-\s+)?)([\w-]+):(?=\s|$)/.exec(line)
    if (cited && field && LITERAL_KEY.test(field[2])) {
      literal = field[1].length
      continue
    }
    const source = cited && !line.includes('[[') ? /^source:[ \t]*(\S.*?)\s*$/.exec(line) : null
    if (source) {
      const from = start + line.indexOf(source[1], 7)
      sites.push({ from, to: from + source[1].length, target: source[1], kind: 'source' })
      continue
    }
    for (const match of line.matchAll(/\[\[[^[\]]+\]\]/g)) {
      const from = start + match.index
      const site = linkSite(content, from, from + match[0].length, openQuote(line.slice(0, match.index)))
      if (site) sites.push(site)
    }
  }
  return sites
}

/** A theme note's plain-text bullets, including any inside code blocks. */
function memberSites(content: string): Site[] {
  if (frontmatterKind(content) !== 'theme') return []
  const from = headerLength(content)
  return [...content.slice(from).matchAll(/^(-[ \t]+)(?!\[\[)(\S.*?)[ \t]*\r?$/gm)].map((match) => {
    const start = from + match.index + match[1].length
    return { from: start, to: start + match[2].length, target: match[2], kind: 'member' }
  })
}

/** Every link in the bullets of a map. The map view reads lines, not Markdown,
 *  so it also shows bullets that Markdown would take for code. */
function mapSites(content: string): Site[] {
  const start = headerLength(content)
  return [...content.slice(start).matchAll(/^[^\S\n]*[-*+][^\S\n].*$/gm)].flatMap((line) =>
    [...line[0].matchAll(/\[\[[^[\]]+\]\]/g)].flatMap((match) => {
      const from = start + line.index + match.index
      return linkSite(content, from, from + match[0].length) ?? []
    }))
}

function bodySites(content: string, map: boolean): Site[] {
  // A distilled quote is checked against its source, so it stays exact.
  const quoted = frontmatterKind(content) !== 'note'
  const start = headerLength(content)
  const sites = map ? mapSites(content) : []
  const shown = new Set(sites.map((site) => site.from))
  const code: Array<[number, number]> = []
  noteParser.parse(content.slice(start)).iterate({
    enter: (node) => {
      if (quoted && node.name === 'Blockquote') return false
      if (node.name === 'FencedCode' || node.name === 'CodeBlock') {
        code.push([start + node.from, start + node.to])
        const list = listBlockText(node.node, (from, to) => content.slice(start + from, start + to))
        for (const { from, to } of list ? readNoteList(list.text).links : []) {
          const site = linkSite(content, start + list!.from + from, start + list!.from + to)
          if (site && !shown.has(site.from)) sites.push(site)
        }
        return false
      }
      if (node.name !== 'Wikilink') return undefined
      const site = linkSite(content, start + node.from, start + node.to)
      if (site && !shown.has(site.from)) sites.push(site)
      return false
    }
  })
  return [...sites, ...memberSites(content).filter((site) =>
    !code.some(([from, to]) => site.from >= from && site.from < to))]
}

/** Every place in a note that can name another note, in order. */
export const noteSites = (path: string, content: string): Site[] =>
  [...headerSites(content), ...bodySites(content, isMap(path))].sort((a, b) => a.from - b.from)

export interface TextChange {
  from: number
  to: number
  text: string
}

/** Change these ranges, given in order, and nothing else. */
export function changeRanges(content: string, changes: TextChange[]): string {
  let after = ''
  let at = 0
  for (const { from, to, text } of changes) {
    after += content.slice(at, from) + text
    at = to
  }
  return after + content.slice(at)
}

const segments = (path: string): string[] => path.replace(/\.md$/i, '').split(/[/\\]/).filter(Boolean)

/** Texts that could name `path`, shortest first from `used` folders deep. A
 *  note at the vault root has no folder to tell it apart from a namesake. The
 *  resolver also accepts the vault's own folder name, so that comes last. */
function spellings(path: string, root: string, used = 1): string[] {
  const parts = segments(path)
  const depth = parts.length - segments(root).length
  const from = Math.min(used, depth)
  const depths = Array.from({ length: depth }, (_, i) => i + 1)
  return [...depths.slice(from - 1), ...depths.slice(0, from - 1), depth + 1].map((n) => parts.slice(-n).join('/'))
}

const linkable = (text: string): boolean => !/[[\]|#]/.test(text) && text === text.trim()

/** The shortest link text that leads from `file` to the note at `path`. */
export function linkText(
  path: string, file: string, root: string, resolve: ReturnType<typeof targetResolver>
): string | undefined {
  return spellings(path, root).find((text) => linkable(text) && resolve(text, file).id === path)
}

export function renamePlanner({ paths, moves, root, aliases = [] }: {
  paths: string[]
  /** Every renamed note, old path to new path. */
  moves: Map<string, string>
  root: string
  /** Names from every header, maps included, by path before the rename. */
  aliases?: readonly NoteAlias[]
}) {
  const moved = (path: string): string => moves.get(path) ?? path
  // A map answers only to its file name, so a rename can add or remove aliases.
  const resolver = (pathOf: (path: string) => string): ReturnType<typeof targetResolver> =>
    targetResolver(paths.map(pathOf), aliases
      .map(({ alias, path }) => ({ alias, path: pathOf(path) })).filter(({ path }) => !isMap(path)))
  const resolveBefore = resolver((path) => path)
  const resolveAfter = resolver(moved)

  /** The note a link would stop reaching, as a path before the rename. */
  const lost = (target: string, file: string): string | null => {
    if (!target) return null
    const { id, sharedAlias } = resolveBefore(target, file)
    // A link to a missing note, or to an alias several notes claim, names no
    // one note. Pinning the second to a path could merge two notes on the map.
    if (id.startsWith('ghost:') || sharedAlias) return null
    return resolveAfter(target, moved(file)).id === moved(id) ? null : id
  }

  /** The shortest text that reaches `path` from `file`, with at least the
   *  folders the writer used. Undefined when no link can spell it. */
  const spell = (site: Site, path: string, file: string): string | undefined => {
    const used = segments(site.target.replace(/^\.?[/\\]/, '')).length
    const extension = /\.md$/i.exec(site.target)?.[0] ?? ''
    return spellings(path, root, used).map((text) => text + extension).find((text) =>
      (site.kind !== 'link' || linkable(text)) && resolveAfter(text, file).id === path)
  }

  /** Whether anything that looks like a link changes meaning. Cheap, and never
   *  misses one, so most notes need no Markdown parse. */
  const mayChange = (file: string, content: string): boolean =>
    [...content.matchAll(/\[\[([^[]+?)\]\]/g)].some((match) => lost(wikilinkTarget(match[1]), file) !== null) ||
    [...headerSites(content), ...memberSites(content)].some((site) => lost(site.target, file) !== null)

  return {
    /** `broken` counts links that no text can point at the new name. */
    edit(file: string, content: string): { edit: LinkEdit | null; broken: number } {
      // A converted document is somebody else's prose, and citations count its characters.
      if (frontmatterKind(content) === 'document' || !mayChange(file, content)) return { edit: null, broken: 0 }
      const path = moved(file)
      const changes: TextChange[] = []
      let broken = 0
      for (const site of noteSites(path, content)) {
        const note = lost(site.target, file)
        if (note === null || (site.kind === 'member' && !moves.has(note))) continue
        const text = site.kind === 'member' ? segments(moved(note)).at(-1) : spell(site, moved(note), path)
        if (text === undefined) broken++
        else if (text !== site.target) changes.push({ from: site.from, to: site.to, text: escapeYaml(text, site.quote ?? '') })
      }
      const edit = { path, before: content, after: changeRanges(content, changes), links: changes.length }
      return { edit: changes.length ? edit : null, broken }
    }
  }
}
