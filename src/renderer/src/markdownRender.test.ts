import { describe, expect, it } from 'vitest'
import type { Citation } from '@shared/types'
import { renderAskMarkdown, renderMarkdown } from './markdownRender'

const passages: Citation[] = [
  { id: 'P1', path: '/vault/alpha/Twin.md', title: 'alpha/Twin', start: 0, end: 3, quote: 'one' },
  { id: 'P2', path: '/vault/beta/Twin.md', title: 'beta/Twin', start: 0, end: 3, quote: 'two' }
]

describe('renderAskMarkdown', () => {
  it('renders only known passage IDs and leaves ordinary wikilinks alone outside Ask', () => {
    const { html, cited } = renderAskMarkdown('See [[P2]], [[Twin]] or [[P9]].', passages)
    expect(cited).toEqual(new Set(['P2']))
    expect(html).toContain('data-target="P2" href="#">beta/Twin</a>')
    expect(html.match(/<a /g)).toHaveLength(1)
    expect(renderMarkdown('[[Twin]]')).toContain('data-target="Twin"')
  })

  it('does not count references that only occur in code or target an anchor', () => {
    const { html, cited } = renderAskMarkdown('`[[P1]]` [[P2#heading]]', passages)
    expect(cited.size).toBe(0)
    expect(html).not.toContain('<a ')
  })
})


it('resolves only managed relative images in the scoped reader and counts repeated placements', () => {
  const id = 'a'.repeat(64)
  const note = '/my vault/Source book.md'
  const input = `![One](figures/${id}.png) and ![Two](figures/${id}.png)`
  const html = renderMarkdown(input, { path: note, runId: 'book' })
  expect(html).toContain('data-occurrence="0"')
  expect(html).toContain('data-occurrence="1"')
  expect(html).toContain(`nodebook-figure://asset/${id}?note=%2Fmy+vault%2FSource+book.md&amp;run=book`)
  const handmade = renderMarkdown(`![Other](nodebook-figure://asset/${id}?note=other)`, { path: note })
  expect(handmade).not.toContain('<img')
  const linked = renderMarkdown(`[![Chart](figures/${id}.png)](https://example.org/)`, { path: note })
  expect(linked).toContain('data-figure-id')
  expect(linked).not.toContain('<a ')
})


it('keeps only web destinations actionable in staged markdown', () => {
  const text = '[Local](note.md) [Email](mailto:test@example.com) [Web](https://example.com/read)'
  const staged = renderMarkdown(text, { path: 'note.md', runId: 'run' })
  expect(staged).toContain('<a>Local</a>')
  expect(staged).toContain('<a>Email</a>')
  expect(staged).toContain('<a href="https://example.com/read">Web</a>')
  expect(renderMarkdown(text)).toContain('<a href="note.md">Local</a>')
})


it('keeps the whole wikilink for a reader who follows it, and names a heading link', () => {
  const html = renderMarkdown('[[Twin#Early life|early]] [[#Later]]')
  expect(html).toContain('data-target="Twin" data-link="Twin#Early life|early">early</a>')
  expect(html).toContain('data-link="#Later">Later</a>')
})


it('shows task boxes that cannot be changed', () => {
  const html = renderMarkdown('- [ ] open\n- [x] **done**\n- [y] neither\n\n1. [X] first\n\n[ ] text')
  expect(html.match(/<input type="checkbox" disabled=""/g)).toHaveLength(3)
  expect(html.match(/checked=""/g)).toHaveLength(2)
  expect(html).toContain('[y] neither')
  expect(html).toContain('<p>[ ] text</p>')
})


it('shows the same task boxes as the editor', () => {
  // The box wins over a link of the same name.
  const named = renderMarkdown('- [x] done\n\n[x]: https://example.org')
  expect(named).toContain('checked=""')
  expect(named).not.toContain('<a ')
  expect(renderMarkdown('- [x] ')).toContain('checked=""')
  expect(renderMarkdown('- a\n- [ ] \n- b')).toContain('<input')
  expect(renderMarkdown('- [x] \n\n[x]: https://example.org')).not.toContain('<a ')
  for (const text of ['- [x]', '- # [x] literal', '-\n  [x] below', '- a\n\n  [x] below', '- Item\n2. [x] done']) {
    expect(renderMarkdown(text)).not.toContain('<input')
  }
})


it('keeps the whole text of a link in a table', () => {
  const html = renderMarkdown('| a |\n| - |\n| [[Book\\|red \\| blue]] |')
  expect(html).toContain('data-target="Book" data-link="Book|red | blue">red | blue</a>')
  expect(renderMarkdown('[[Book|]]')).toContain('>Book</a>')
})
