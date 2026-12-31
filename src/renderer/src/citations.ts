import type { Citation } from '@shared/types'

import { propertiesEnd } from '@shared/markdown/headings'
import { headerLength } from '@shared/markdown/noteHeader'
import { editorText } from '@shared/markdown/noteParser'
import type { NoteCitation } from '@shared/markdown/noteCitations'
export { parseCitations, parseDocumentNote, type NoteCitation, type NoteDocument } from '@shared/markdown/noteCitations'

// ---------------------------------------------------------------------------
// Self-healing citation spans — a source note can be edited after a distill
// run, so the recorded [start,end) can drift. If the quote no longer matches
// at that span, search the content for it before giving up.
// ---------------------------------------------------------------------------

/** Collapse whitespace runs to a single space and trim, for a reflow-tolerant
 *  equality check between the recorded span's text and its quote. */
function normalizeWs(s: string): string {
  return s.replace(/\s+/g, ' ').trim()
}

/** Where `quote` is in `haystack`, tolerating whitespace reflow: the first two places
 *  at most, which is enough to tell whether there is only one. Other capitals count
 *  only when nothing else matches. It compares text and not a pattern, because a
 *  passage chosen by hand can be too long for a regular expression. */
function locateQuote(haystack: string, quote: string): { start: number; end: number }[] {
  const flat = haystack.replace(/\s+/g, ' ')
  const wanted = normalizeWs(quote)
  if (!wanted) return []
  /** A place in `flat` as a place in `haystack`. */
  const place = (at: number): number => {
    let gone = 0
    for (const run of haystack.matchAll(/\s{2,}/g)) {
      if (run.index - gone >= at) break
      gone += run[0].length - 1
    }
    return at + gone
  }
  // The one capital whose small letter is longer would move the places after it.
  const small = (text: string): string => text.replace(/\u0130/g, 'I').toLowerCase()
  for (const [text, words] of [[flat, wanted], [small(flat), small(wanted)]]) {
    const first = text.indexOf(words)
    if (first < 0) continue
    return [first, text.indexOf(words, first + 1)].filter((at) => at >= 0)
      .map((at) => ({ start: place(at), end: place(at + words.length - 1) + 1 }))
  }
  return []
}

export type CitationSpanResult =
  | { status: 'ok' | 'relocated' | 'unverified'; start: number; end: number }
  | { status: 'not-found' }
  | { status: 'ambiguous' }

/**
 * Resolve where a citation's span actually is in the source note's current
 * `content`. A citation with no recorded quote is trusted as-is ('unverified'
 * — legacy behavior, from before quotes were captured). Otherwise: if the
 * text at [start,end) still matches the quote (whitespace-tolerant), it's
 * 'ok'; if the quote is found in one other place, 'relocated' to that span; if it
 * is in several, 'ambiguous'; if it can't be found anywhere, 'not-found'. For the
 * last two the caller should open the note without a selection and say so.
 */
export function resolveCitationSpan(content: string, c: NoteCitation): CitationSpanResult {
  if (c.quoteOnly) return { status: 'not-found' }
  // Asking for the source back in Revisit Notes puts two lines above every passage, or
  // a whole header if there was none.
  const header = content.slice(0, headerLength(content))
  const rest = header.replace(/^revisit(?:ed)?:[^\n]*\n/gm, '')
  const moved = /^---\s*---\s*$/.test(rest) ? header.length : header.length - rest.length
  if (c.quote === undefined) return { status: 'unverified', start: c.start + moved, end: c.end + moved }
  const quote = normalizeWs(c.quote)
  const fits = [...new Set([0, moved])].map((by) => ({ start: c.start + by, end: c.end + by }))
    .filter(({ start, end }) => start >= header.length && normalizeWs(content.slice(start, end)) === quote)
  // Nothing tells whether the dates came before the citation or after it.
  if (fits.length > 1) return { status: 'ambiguous' }
  if (fits.length) return { status: 'ok', ...fits[0] }
  // The header can quote the same words as evidence. The passage is below it.
  const { text, place } = editorText(content)
  const top = place(propertiesEnd(text.split('\n')))
  const [loc, another] = locateQuote(content.slice(top), c.quote)
  if (another) return { status: 'ambiguous' }
  return loc ? { status: 'relocated', start: top + loc.start, end: top + loc.end } : { status: 'not-found' }
}

/**
 * Where a passage from Ask or a search result is in the note, or null when that is
 * not certain. The place it was indexed at does not settle it: after an edit,
 * another copy of the same words can be there.
 */
export function resolveAskPassage(
  content: string, { quote }: Pick<Citation, 'quote'>
): { start: number; end: number } | null {
  if (!quote) return null
  const at = content.indexOf(quote)
  if (at < 0 || content.indexOf(quote, at + 1) !== -1) return null
  return { start: at, end: at + quote.length }
}

export const inSeveralPlaces = (title: string): string =>
  `“${title}” has this passage in more than one place, so none is marked.`

/** What to tell the reader when `resolveAskPassage` finds no certain place. */
export function passageProblem(content: string, quote: string, title: string): string {
  return quote && content.includes(quote)
    ? inSeveralPlaces(title)
    : `Couldn’t find this passage in “${title}”. The note may have changed.`
}

/** A span of a file as the editor counts it, with one character for every line end. */
export function editorSpan(content: string, start: number, end: number): { from: number; to: number } {
  const place = (at: number): number => content.slice(0, at).replace(/\r\n?/g, '\n').length
  return { from: place(start), to: place(end) }
}
