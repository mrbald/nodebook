import {
  fixedHeading, headingFinder, textHeadings, unmarked, type Heading, type HeadingRef, type PlacedHeading
} from '../shared/markdown/headings'
import { headerLength } from '../shared/markdown/noteHeader'
import { editorText } from '../shared/markdown/noteParser'
import { targetResolver, type NoteAlias } from '../shared/markdown/resolveTarget'
import { wikilinkHeading, wikilinkTarget } from '../shared/markdown/wikilink'
import { frontmatterKind } from './harvest'
import { applyChanges, changeRanges, headerSites, siteChange, isMap, noteSites, type LinkEdit, type TextChange } from './renameLinks'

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
  const after = headingsOf(renamed)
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

/** The headings of a note before and after, in the same order. */
export interface ChangedHeadings {
  before: Pick<Heading, 'text'>[]
  after: Pick<Heading, 'text'>[]
  /** Where the reader's own new words are. Links inside them stay as written. */
  words?: { from: number; to: number }
}

export const headingsOf = (content: string): PlacedHeading[] => textHeadings(editorText(content).text)

/** Links that have to follow the headings in `changed`, which is by note. */
export function headingPlanner({ changed, paths, aliases }: {
  changed: ReadonlyMap<string, ChangedHeadings>
  paths: string[]
  aliases: readonly NoteAlias[]
}) {
  // As the window resolves a link: a map answers only to its file name.
  const resolve = targetResolver(paths, aliases.filter(({ path }) => !isMap(path)))
  const finders = new Map([...changed].map(([path, { before, after }]) => {
    const [was, now] = [headingFinder(before), headingFinder(after)]
    /** The heading a link stops opening, or -1. Many links share their words. */
    const known = new Map<string, number>()
    const lost = (text: string): number => {
      let index = known.get(text)
      if (index === undefined) {
        index = was(text)
        if (index >= 0 && now(text) === index) index = -1
        known.set(text, index)
      }
      return index
    }
    return [path, { lost, now, after }]
  }))

  const opened = (note: string, file: string) => finders.get(note ? resolve(note, file).id : file)

  /** Whether anything that looks like a link changes meaning. Cheap, and never
   *  misses one, so most notes need no Markdown parse. */
  const mayChange = (file: string, content: string): boolean =>
    [...content.matchAll(/\[\[([^[]+?)\]\]/g)].some((match) => {
      const text = wikilinkHeading(match[1])
      return text !== undefined && (opened(wikilinkTarget(match[1]), file)?.lost(text) ?? -1) >= 0
    }) || headerSites(content).some(({ target, heading }) => heading && (opened(target, file)?.lost(heading.text) ?? -1) >= 0)

  return {
    /** `content` already has the reader's new heading. `broken` counts links that
     *  will open no heading, and `wrong` links that will open another one, because
     *  no text can reach theirs. */
    edit(file: string, content: string): { edit: LinkEdit | null; broken: number; wrong: number } {
      const count = { broken: 0, wrong: 0 }
      if (frontmatterKind(content) === 'document' || !mayChange(file, content)) return { edit: null, ...count }
      const own = changed.get(file)?.words
      const changes: TextChange[] = []
      for (const site of noteSites(file, content)) {
        const { target, heading } = site
        const note = heading && opened(target, file)
        if (!note || (own && heading.from >= own.from && heading.to <= own.to)) continue
        const index = note.lost(heading.text)
        if (index < 0) continue
        const { text } = note.after[index]
        // The editor looks for the words as they are written, also between quotes.
        const change = [text, unmarked(text)].filter(linkable)
          .map((words) => siteChange(content, site, heading, words)).find((found) => found && note.now(found.text) === index)
        if (change) changes.push(change)
        else if (note.now(heading.text) < 0) count.broken++
        else count.wrong++
      }
      const { after, kept } = applyChanges(content, changes)
      count.broken += changes.length - kept
      return { edit: kept ? { path: file, before: content, after, links: kept } : null, ...count }
    }
  }
}

/** Each round follows one more heading that quotes another, and no vault has so many in a row. */
const MOST_ROUNDS = 100

/**
 * Every change that makes links follow the headings in `changed`. A heading can
 * itself hold a link. Its words then change too, and so must the links to it, in
 * any note, so this goes round until no heading changes any more.
 */
export async function followHeadings({ contents, locked, changed, paths, aliases, pause }: {
  /** Each note's text, with the change that started this. */
  contents: ReadonlyMap<string, string>
  /** The notes among them that cannot be saved. Their headings stay. */
  locked: ReadonlySet<string>
  changed: ReadonlyMap<string, ChangedHeadings>
  paths: string[]
  aliases: readonly NoteAlias[]
  /** Lets the window answer in between. */
  pause?: () => Promise<void>
}): Promise<{ edits: Map<string, LinkEdit>; broken: number; wrong: number; left: string[] }> {
  let now = new Map(changed)
  for (let round = 0; round < MOST_ROUNDS; round++) {
    const planner = headingPlanner({ changed: now, paths, aliases })
    const found = { edits: new Map<string, LinkEdit>(), broken: 0, wrong: 0, left: [] as string[] }
    const next = new Map(changed)
    let seen = 0
    for (const [file, content] of contents) {
      if (++seen % 100 === 0) await pause?.()
      const { edit, broken, wrong } = planner.edit(file, content)
      found.broken += broken
      found.wrong += wrong
      if (!edit) continue
      if (locked.has(file)) {
        found.left.push(file)
        found.broken += edit.links
        continue
      }
      found.edits.set(file, edit)
      const after = headingsOf(edit.after)
      const { before, words } = changed.get(file) ?? { before: headingsOf(content) }
      if (after.some(({ text }, i) => text !== before[i]?.text)) next.set(file, { before, after, words })
    }
    const settled = next.size === now.size && [...next].every(([file, { after }]) =>
      after.every(({ text }, i) => text === now.get(file)?.after[i]?.text))
    if (settled) return found
    now = next
  }
  throw new Error('Too many headings here link to each other. Change one of them first.')
}
