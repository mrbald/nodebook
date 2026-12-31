import { markdown } from '@codemirror/lang-markdown'
import { GFM } from '@lezer/markdown'
import { editorText, noteParser } from '@shared/markdown/noteParser'
import { quoteBlock, thoughtNote } from '@shared/markdown/thoughtNote'
import { WikilinkExtension } from '@shared/markdown/wikilink'
import { describe, expect, it } from 'vitest'
import { parseCitations, resolveCitationSpan } from './citations'
import { computeSpans } from './editor/livePreview'
import { parsedState } from './editor/parsedState'
import { renderMarkdown } from './markdownRender'

const quoteAll = (text: string): string => quoteBlock(text, 0, text.length)
const nodes = (text: string): Set<string> => {
  const names = new Set<string>()
  noteParser.parse(text).iterate({ enter: ({ name }) => { names.add(name) } })
  return names
}
/** What the quote says on paper, where backslashes do not show. */
const words = (quote: string): string => renderMarkdown(quote)
  .replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&')
  .replace(/\u00a0/g, ' ').split('\n').map((line) => line.trimEnd()).filter(Boolean).join('\n')

/** What Reading view shows of a part of `text`. Of a link that is only partly in it, the
 *  characters count. */
function onScreen(text: string, from = 0, to = text.length): string {
  const state = parsedState({ doc: text, extensions: [markdown({ extensions: [GFM, WikilinkExtension] })] })
  let shown = ''
  let at = from
  for (const span of computeSpans(state, [{ from: 0, to: text.length }], false)) {
    if (!['hide', 'link', 'pill'].includes(span.kind) || span.from < at || span.to > to) continue
    shown += text.slice(at, span.from) + (span.kind === 'hide' ? '' : span.label ?? `[[${span.target}]]`)
    at = span.to
  }
  return shown + text.slice(at, to)
}

describe('quoteBlock', () => {
  it('leaves prose as it is, with its bold, code and web links', () => {
    const text = 'The **quick** _fox_ ran\nto `a[[b]]` and [a site](https://example.org).\n\nThen 3 * 4 = 12; well-known.'
    expect(quoteAll(text)).toBe(
      '> The **quick** _fox_ ran\n> to `a[[b]]` and [a site](https://example.org).\n>\n> Then 3 * 4 = 12; well-known.')
  })

  it.each([
    ['a link to a note', 'See [[Ada Lovelace|Ada]] and `a[[0]]`, **both**.'],
    ['a picture', 'See ![plan](figures/a.png) and **her**.'],
    ['a link to a file, which leads elsewhere from another folder', 'A **bold** [plan](../plan.md) and [site](https://example.org).']
  ])('shows the characters of a paragraph with %s', (_name, text) => {
    const quote = quoteAll(text)
    for (const kind of nodes(quote)) expect(kind).not.toMatch(/Wikilink|Image|^Link$|Strong|Code/)
    expect(words(quote)).toBe(text)
  })

  it('does not make a property of a quoted one', () => {
    expect(quoteAll('status:: active')).toBe('> status:\\: active')
    expect(quoteAll('Use std::vector here')).toBe('> Use std:\\:vector here')
  })

  it.each([
    ['heading', '## Part two\nText below.'],
    ['underlined heading', 'Part two\n========'],
    ['list', '- one\n  - two\n- three'],
    ['numbered list', '1. one\n2) two'],
    ['task', '- [ ] Check the date'],
    ['quote', '> Said she.\n> And he.'],
    ['rule', '* * *'],
    ['table', '| Year | What |\n| ---: | --- |\n| 1815 | Ada |'],
    ['table without outer bars', 'Year | What\n---|---\n1815 | Ada'],
    ['web address of a link', '[ada]: https://example.org'],
    ['HTML', '<div class="a">\ntext\n</div>'],
    ['code', '```js\nconst a = b[[0]] * c * d\n  f(_x_, y::z)\n```']
  ])('shows a %s as the same text', (_name, text) => {
    const quote = quoteAll(text)
    const kinds = nodes(quote)
    for (const kind of kinds) expect(kind).not.toMatch(/Heading|List|Code[BI]|Fenced|Table|Rule|Task|HTMLBlock|Wikilink|LinkReference/)
    expect(words(quote)).toBe(text)
  })

  it.each([
    ['See `2**x**3` here', '2**x**3'],
    ['See `2**x**3` here', 'See `2**x'],
    ['See `a` and **b**', '` and **b**'],
    ['See [[Ada]] and `https://example.org/x`.', 'See [[Ada]] and `https://example.org/x`.'],
    ['See [[Ada]] and *www.example.org/x_y*.', 'See [[Ada]] and *www.example.org/x_y*.']
  ])('shows of %j the part %j as it is', (text, part) => {
    const from = text.indexOf(part)
    const quote = quoteBlock(text, from, from + part.length)
    expect(words(quote)).toBe(part)
    expect(onScreen(quote)).toBe(`> ${part}`)
  })

  it('shows what was selected, whatever the text is', () => {
    const parts = ['a', 'b', 'c d', ' ', ' ', '\n', '`', '`', '``', '*', '*', '**', '_', '__', '~~', '[', ']', '[[', ']]', '](https://x.org)', '(', ')', '!',
      '<', '>', '\\', ':', '::', '|', '#', '-', '1.', '=', '&', '&lt;', 'https://x.org/a', 'http://y.org', 'HTTPS://Z.org', 'www.x.org/b', '<https://x.org>',
      'me@x.org', 'mailto:me@x.org', '`a*b`', '**b**', '*c*', '[a](https://x.org)', '[[Ada]]']
    let seed = 11
    const next = (n: number): number => { seed = (seed * 48271) % 2147483647; return seed % n }
    const same = (text: string): string => text.replace(/&lt;/g, '<').replace(/[\s\u00a0]+/g, ' ').trim()
    let asItWas = 0
    for (let i = 0; i < 6000; i++) {
      const text = Array.from({ length: 2 + next(12) }, () => parts[next(parts.length)]).join('').replace(/\n\s*\n/g, '\n').trim()
      const whole = next(3) === 0
      const from = whole ? 0 : next(text.length)
      const to = whole ? text.length : from + 1 + next(text.length - from)
      const selected = text.slice(from, to)
      if (!selected.trim()) continue
      const quote = quoteBlock(text, from, to)
      const about = JSON.stringify({ text, selected, quote })
      const screen = same(onScreen(quote).replace(/^> ?/gm, ''))
      const print = same(words(quote))
      if (screen === same(selected) && print === same(selected)) continue
      // Then its bold, code and links are those of the source.
      expect(screen, about).toBe(same(onScreen(text, from, to)))
      if (print !== screen) expect(same(words(text)), about).toContain(print)
      asItWas++
    }
    expect(asItWas).toBeGreaterThan(300)
  }, 30_000) // A slow machine needs more than the usual 5 seconds.

  it('takes a paragraph of very many lines', () => {
    const text = 'a\n'.repeat(140_000).trim()
    expect(quoteAll(text)).toHaveLength(140_000 * 4 - 1)
  })

  it('reads a part of a code block as code, though its fence is not selected', () => {
    const text = 'Before\n\n```\nfirst\n    a * b * c\n\n    d_e_f\n```\n'
    const from = text.indexOf('a * b')
    expect(words(quoteBlock(text, from, text.lastIndexOf('\n```\n')))).toBe('    a * b * c\n    d_e_f')
  })
})

/** The note as the app writes it, about `passage` in `content`. */
function noteAbout(content: string, passage: string, source = 'Book'): string {
  const { text } = editorText(content)
  const from = text.indexOf(passage)
  expect(from).toBeGreaterThanOrEqual(0)
  const made = thoughtNote(content, from, from + passage.length, source)
  return `${made.header}\n\n# My thought\n\n${made.text}\n`
}

describe('thoughtNote', () => {
  it.each([['\n'], ['\r\n']])('keeps the exact characters of the file (%j)', (end) => {
    const content = ['---', 'kind: document', '---', '# Book', '', 'One "two" \\ three', 'four [[Ada]] five.', '', 'status:: six', ''].join(end)
    const passage = 'two" \\ three\nfour [[Ada]] five.\n\nstatus:: six'
    const note = noteAbout(content, passage)
    const [cite] = parseCitations(note)
    expect(cite).toEqual({
      source: 'Book', chunk: 0, start: content.indexOf('two'), end: content.indexOf('six') + 3, quote: passage.replaceAll('\n', end)
    })
    expect(resolveCitationSpan(content, cite)).toEqual({ status: 'ok', start: cite.start, end: cite.end })
  })

  it('holds a long passage', () => {
    const passage = 'A line of "text" with a \\ in it.\n'.repeat(20_000).trim()
    const [cite] = parseCitations(noteAbout(`${passage}\n`, passage))
    expect(cite.quote).toBe(passage)
  })
})
