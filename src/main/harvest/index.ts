import { basename } from 'path'
import type { Tree } from '@lezer/common'
import { HEADER } from '../../shared/markdown/noteHeader'
import { editorText, noteParser } from '../../shared/markdown/noteParser'
import { wikilinkTarget } from '../../shared/markdown/wikilink'
import { readField } from '../../shared/properties'
import type { NoteKind } from '../../shared/types'
import { headerProperties } from '../../shared/markdown/yamlHeader'

export type { NoteKind }

/**
 * The harvest parser — a pure function that turns one markdown file into the
 * rows the index needs. Uses the same `@lezer/markdown` parser (plus our
 * `WikilinkExtension`) the editor uses, so the index sees exactly what you see.
 *
 * Pure and DOM-free → golden-file tested in Node. No SQLite, no fs here; the
 * indexer owns persistence.
 */


export interface Triple {
  subject: string
  relation: string
  object: string
  /** Written without `[[ ]]`, such as `status: draft`: text, even when a note
   *  has that name. */
  plain?: true
}

export interface Harvested {
  /** First H1, falling back to the file's base name. */
  title: string
  /** Full-text payload for FTS (raw content for now — FTS5 tokenizes it). */
  text: string
  triples: Triple[]
  /** Other names this note answers to: `aliases` in its YAML header. */
  aliases: string[]
  /** What this file IS, from its frontmatter `kind:` — see `frontmatterKind`. */
  kind: NoteKind
}

const KINDS = new Set<string>(['document', 'theme', 'concept', 'claim', 'entity'])

/**
 * The `kind:` a file declares in its frontmatter, or `note`.
 *
 * Pure and deliberately narrow: only a leading `---` block counts, only a
 * single-word value, and only a value from the known set — anything else is an
 * ordinary note. So a note that merely *mentions* `kind: document` in its body,
 * or writes `kind: my own thing`, is never mistaken for a distilled document.
 */
export function frontmatterKind(content: string): NoteKind {
  const fm = HEADER.exec(content)
  if (!fm) return 'note'
  const m = /^kind:[ \t]*([A-Za-z]+)[ \t]*\r?$/m.exec(fm[1])
  const kind = m?.[1].toLowerCase()
  return kind && KINDS.has(kind) ? (kind as NoteKind) : 'note'
}

/** The other names a note's YAML header gives it. Generated notes keep only
 *  bookkeeping there. */
export function headerAliases(content: string): string[] {
  if (frontmatterKind(content) !== 'note') return []
  const names = headerProperties(HEADER.exec(content)?.[1] ?? '')
    // `[[C#]]` means the note `C`, so a name with link syntax in it can never be linked to.
    .filter(([key, value]) => key === 'aliases' && !/[[\]|#]/.test(value))
  return [...new Set(names.map(([, value]) => value))]
}

interface Span { from: number; to: number }

/** The words of the first `# ` heading: the cheap title, for a file big enough
 *  that a full markdown parse is not worth its cost. */
function fastHeading(content: string): Span | null {
  const match = /^#[ \t]+(.+?)[ \t]*$/m.exec(content)
  if (!match) return null
  const from = match.index + match[0].indexOf(match[1], 1)
  return { from, to: from + match[1].length }
}

/** The words of the first H1 that has any. */
function firstHeading(body: string, tree: Tree): Span | null {
  let heading: Span | null = null
  tree.iterate({
    enter: (node) => {
      if (heading) return false
      if (node.name !== 'ATXHeading1') return undefined
      const mark = node.node.firstChild
      const start = mark?.name === 'HeaderMark' ? mark.to : node.from
      const text = body.slice(start, node.to)
      if (text.trim()) heading = { from: start + text.length - text.trimStart().length, to: start + text.trimEnd().length }
      return false
    }
  })
  return heading
}

/** Where in the file the words of the heading are that gave the note this title. Null
 *  if the file name gave it. */
export function titleHeading(content: string, title: string): Span | null {
  const kind = frontmatterKind(content)
  if (kind === 'document') return fastHeading(content)
  // Reading can stop at the last line that could be the heading.
  const words = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const line = [...content.matchAll(new RegExp(`#\\s+${words}[^\\r\\n]*`, 'g'))].at(-1)
  if (!line) return null
  const start = kind === 'note' ? 0 : HEADER.exec(content)?.[0].length ?? 0
  const { text, place } = editorText(content.slice(start, line.index + line[0].length))
  const heading = firstHeading(text, noteParser.parse(text))
  return heading && { from: start + place(heading.from), to: start + place(heading.to) }
}

/**
 * Header keys Nodebook writes for its own bookkeeping. They never become
 * properties, in any note, so provenance stays out of the graph.
 */
const RESERVED_KEY = /^(?:kind|source|cite|hash|document|where|quote|span|chunk|vault-.*)$/

/** The two dates of Revisit Notes. The reader can put them in a generated note too. */
const REVISIT_KEY = /^revisit(?:ed)?$/i

function revisitDates(noteName: string, content: string): Triple[] {
  return headerProperties(HEADER.exec(content)?.[1] ?? '')
    .filter(([key, value]) => REVISIT_KEY.test(key) && value && !value.includes('[['))
    .map(([relation, object]) => ({ subject: noteName, relation, object, plain: true }))
}

/** One link, or several with commas between them: `author:: [[Ada]], [[Bob]]`. */
const LINKS_ONLY = /^\[\[[^[\]]+\]\](?:\s*,\s*\[\[[^[\]]+\]\])*$/

export function harvest(
  path: string,
  content: string,
  { linkedFieldsOnly = false, ignoreQuoteBlocks = false }:
  { linkedFieldsOnly?: boolean; ignoreQuoteBlocks?: boolean } = {}
): Harvested {
  const noteName = basename(path).replace(/\.md$/i, '')

  // A `kind: document` note is a whole converted book — up to megabytes of
  // prose the user never wrote. Parsing it costs main-thread time for nothing:
  // a book has no `key:: value` fields, and any `[[link]]` in it is the
  // author's prose, not a knowledge edge. So it gets the cheap path — a title
  // and the full text for search — and no triples but the days it comes back.
  const kind = frontmatterKind(content)
  if (kind === 'document') {
    const heading = fastHeading(content)
    return { title: heading ? content.slice(heading.from, heading.to) : noteName, text: content, triples: revisitDates(noteName, content), aliases: [], kind }
  }

  const distilled = kind !== 'note' || ignoreQuoteBlocks
  const { text: body } = editorText(content.slice(distilled ? HEADER.exec(content)?.[0].length ?? 0 : 0))
  const tree = noteParser.parse(body)

  const heading = firstHeading(body, tree)
  const triples: Triple[] = []
  const literalRanges: Array<[number, number]> = []

  tree.iterate({
    enter: (node) => {
      if (node.name === 'FencedCode' || node.name === 'CodeBlock' || (distilled && node.name === 'Blockquote')) {
        literalRanges.push([node.from, node.to])
        return false
      }
      // Wikilinks only exist as nodes outside code spans/blocks (inline parsing
      // doesn't run there), so this never picks up `[[...]]` inside a fence.
      if (node.name === 'Wikilink') {
        const target = wikilinkTarget(body.slice(node.from + 2, node.to - 2))
        if (target) triples.push({ subject: noteName, relation: 'links_to', object: target })
      }
      return undefined
    }
  })

  // Typed fields: our own line pass, skipping any line inside a code block.
  let offset = 0
  for (const line of body.split('\n')) {
    const lineStart = offset
    const lineEnd = offset + line.length
    offset = lineEnd + 1 // account for the consumed '\n'
    if (literalRanges.some(([f, t]) => lineStart < t && lineEnd > f)) continue
    const field = readField(line)
    if (!field?.value) continue
    const { name: relation, value } = field
    if (LINKS_ONLY.test(value)) {
      for (const [, inner] of value.matchAll(/\[\[([^[\]]+)\]\]/g)) {
        const object = wikilinkTarget(inner)
        if (object) triples.push({ subject: noteName, relation, object })
      }
    } else if (!linkedFieldsOnly) triples.push({ subject: noteName, relation, object: value, plain: true })
  }

  // The YAML header of a note someone wrote. Generated notes keep bookkeeping
  // there, and a saved `.map.md` is a view rather than a note.
  let aliases: string[] = []
  if (distilled) {
    if (!linkedFieldsOnly) triples.push(...revisitDates(noteName, content))
  } else if (!/\.map\.md$/i.test(path)) {
    aliases = headerAliases(content)
    const linked = new Set(triples.filter((t) => t.relation === 'links_to').map((t) => t.object))
    for (const [relation, value] of headerProperties(HEADER.exec(content)?.[1] ?? '')) {
      if (RESERVED_KEY.test(relation) || relation === 'aliases') continue
      const asLink = /^\[\[([^[\]]+)\]\]$/.exec(value)
      const object = asLink ? wikilinkTarget(asLink[1]) : relation === 'tags' ? value.replace(/^#/, '') : value
      if (!object || (linkedFieldsOnly && !asLink)) continue
      triples.push({ subject: noteName, relation, object, ...(asLink ? {} : { plain: true }) })
      // The markdown pass above already saw most of these links in the header.
      if (asLink && !linked.has(object)) {
        linked.add(object)
        triples.push({ subject: noteName, relation: 'links_to', object })
      }
    }
  }

  return { title: heading ? body.slice(heading.from, heading.to) : noteName, text: content, triples, aliases, kind }
}
