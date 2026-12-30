import {
  fixedHeading, headingFinder, textHeadings, unmarked, type HeadingRef, type PlacedHeading
} from '../shared/markdown/headings'
import { headerLength } from '../shared/markdown/noteHeader'
import { editorText } from '../shared/markdown/noteParser'
import { targetResolver, type NoteAlias } from '../shared/markdown/resolveTarget'
import { wikilinkHeading, wikilinkTarget } from '../shared/markdown/wikilink'
import { frontmatterKind } from './harvest'
import { canHold, changeRanges, escapeYaml, headerSites, isMap, noteSites, type LinkEdit, type TextChange } from './renameLinks'

/**
 * Renaming a heading, and the links that have to follow it. Pure, like
 * `renameLinks.ts`: the caller reads and writes the notes. A link is changed only
 * if it opened a heading before and would not open that same one afterwards.
 */

export interface RenamedHeading {
  content: string
  /** Where the new words are in `content`. */
  from: number
  to: number
  index: number
  before: PlacedHeading[]
  after: PlacedHeading[]
}

/** Change the words of one heading and nothing else. Throws, in words for the
 *  reader, when that is not what would happen. */
export function renameHeading(path: string, content: string, { index, source }: HeadingRef, words: string): RenamedHeading {
  const { text: shown, place } = editorText(content)
  const before = textHeadings(shown)
  const heading = before[index]
  if (heading?.source !== source) throw new Error('The note changed. Try again.')
  // As the map reads it: the first `#` heading, with no item above it.
  const title = index === before.findIndex(({ level }) => level === 1) &&
    !/^[ \t]*[-*+][ \t]/m.test(shown.slice(headerLength(shown), heading.from))
  const note = { document: frontmatterKind(content) === 'document', map: isMap(path), title }
  const text = words.trim()
  const fixed = fixedHeading(source, note) ?? fixedHeading(text, note)
  if (fixed) throw new Error(fixed)

  const from = place(heading.sourceFrom)
  const end = place(heading.sourceFrom + source.length)
  const renamed = changeRanges(content, [{ from, to: end, text }])
  const after = textHeadings(editorText(renamed).text)
  // Some words end a heading or start something else, such as a list.
  const same = after.length === before.length && after.every((now, i) =>
    now.level === before[i].level && now.source === (i === index ? text : before[i].source))
  if (!same || /[\r\n]/.test(text)) throw new Error(`“${text}” can't be the words of this heading.`)
  return { content: renamed, from, to: from + text.length, index, before, after }
}

/** Another heading that the same link text would open. */
export const hasTwin = ({ after, index }: RenamedHeading): boolean =>
  after.some((other, i) => i !== index && headingFinder([other])(after[index].text) === 0)

/** Text a link can hold wherever it stands. A backslash could swallow the `|`
 *  after it, and a backtick could start code. */
const linkable = (text: string): boolean => text !== '' && !/[[\]|`\\]/.test(text)

export function headingPlanner({ path: target, renamed: { before, after, from, to }, paths, aliases }: {
  path: string
  renamed: RenamedHeading
  paths: string[]
  aliases: readonly NoteAlias[]
}) {
  // As the window resolves a link: a map answers only to its file name.
  const resolve = targetResolver(paths, aliases.filter(({ path }) => !isMap(path)))
  const placeBefore = headingFinder(before)
  const placeAfter = headingFinder(after)

  /** The heading a link stops opening, or -1. Many links share their words. */
  const known = new Map<string, number>()
  const lost = (text: string): number => {
    let index = known.get(text)
    if (index === undefined) {
      index = placeBefore(text)
      if (index >= 0 && placeAfter(text) === index) index = -1
      known.set(text, index)
    }
    return index
  }

  const opens = (note: string, file: string): boolean => (note ? resolve(note, file).id : file) === target

  /** Whether anything that looks like a link changes meaning. Cheap, and never
   *  misses one, so most notes need no Markdown parse. */
  const mayChange = (file: string, content: string): boolean =>
    [...content.matchAll(/\[\[([^[]+?)\]\]/g)].some((match) => {
      const text = wikilinkHeading(match[1])
      return text !== undefined && opens(wikilinkTarget(match[1]), file) && lost(text) >= 0
    }) || headerSites(content).some(({ target: note, heading }) => heading && opens(note, file) && lost(heading.text) >= 0)

  return {
    /** `content` is the note's text, with the new heading if it is the note that
     *  holds it. `broken` counts links that will open no heading, and `wrong`
     *  links that will open another one, because no text can reach theirs. */
    edit(file: string, content: string): { edit: LinkEdit | null; broken: number; wrong: number } {
      const count = { broken: 0, wrong: 0 }
      if (frontmatterKind(content) === 'document' || !mayChange(file, content)) return { edit: null, ...count }
      const changes: TextChange[] = []
      for (const site of noteSites(file, content)) {
        const { target: note, heading, quote = '' } = site
        if (!heading || !opens(note, file)) continue
        // Links inside the new words are as the reader wrote them.
        if (file === target && heading.from >= from && heading.to <= to) continue
        const index = lost(heading.text)
        if (index < 0) continue
        const { text } = after[index]
        const next = [text, unmarked(text)].filter(linkable).map((words) => escapeYaml(words, quote))
          .find((words) => placeAfter(words) === index && canHold(site, words))
        if (next !== undefined) changes.push({ from: heading.from, to: heading.to, text: next })
        else if (placeAfter(heading.text) < 0) count.broken++
        else count.wrong++
      }
      const edit = { path: file, before: content, after: changeRanges(content, changes), links: changes.length }
      return { edit: changes.length ? edit : null, ...count }
    }
  }
}

/** A planner that knows the headings as they will be, and the changes to the note
 *  that holds them. A heading can itself hold a link to the renamed one. Its words
 *  then change too, and so must the links to it. */
export function settledPlanner(options: Parameters<typeof headingPlanner>[0]) {
  const { path, renamed } = options
  let { after } = renamed
  for (let round = 0; ; round++) {
    const planner = headingPlanner({ ...options, renamed: { ...renamed, after } })
    const own = planner.edit(path, renamed.content)
    const now = textHeadings(editorText(own.edit?.after ?? renamed.content).text)
    if (round === 5 || now.every(({ text }, i) => text === after[i]?.text)) return { planner, own }
    after = now
  }
}
