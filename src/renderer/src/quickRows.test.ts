import { describe, expect, it } from 'vitest'
import type { AppCommand } from '@shared/commands'
import { quickRows, type QuickRow, type QuickSources } from './quickRows'

const file = (rel: string): QuickSources['files'][number] =>
  ({ path: `/v/${rel}`, rel, name: rel.split('/').pop()!.replace(/\.md$/, '') })
const commands: AppCommand[] = [{ cmd: 'print', label: 'Print…' }, { cmd: 'map', label: 'Knowledge Map' }]
const sources = (rels: string[], over: Partial<QuickSources> = {}): QuickSources =>
  ({ files: rels.map(file), aliases: [], recent: [], commands, ...over })
const show = (row: QuickRow): string =>
  row.kind === 'note' ? row.file.rel : row.kind === 'command' ? `> ${row.command.label}` : `? ${row.text}`

describe('quickRows', () => {
  it('lists only recent notes while the box is empty', () => {
    expect(quickRows('  ', sources(['a.md', 'b.md'], { recent: [file('b.md')] })).map(show)).toEqual(['b.md'])
  })

  it('puts the best title match first, then folders, commands and the text search', () => {
    const rels = ['map/notes.md', 'bitmap.md', 'my map.md', 'mapping.md', 'map.md', 'other.md']
    expect(quickRows('map', sources(rels)).map(show)).toEqual(
      ['map.md', 'mapping.md', 'my map.md', 'bitmap.md', 'map/notes.md', '> Knowledge Map', '? map'])
  })

  it('finds an alias, shows it, and ranks it just below the same match in a title', () => {
    const aliases = [{ alias: 'Countess', path: '/v/Ada.md' }]
    const rows = quickRows('countess', sources(['Ada.md', 'Countess.md', 'Countess notes.md'], { aliases }))
    expect(rows.slice(0, 3)).toMatchObject([
      { file: { name: 'Countess' }, alias: undefined },
      { file: { name: 'Ada' }, alias: 'Countess' },
      { file: { name: 'Countess notes' }, alias: undefined }
    ])
  })

  it('ignores case and accents, however they are stored', () => {
    expect(quickRows('CAFE', sources(['Cafe\u0301.md'])).map(show)[0]).toBe('Cafe\u0301.md')
    expect(quickRows('caf\u00e9', sources(['cafe.md'])).map(show)[0]).toBe('cafe.md')
  })

  it('matches words spread over the folder and the title', () => {
    expect(quickRows('people ada', sources(['people/Ada.md', 'Ada.md'])).map(show))
      .toEqual(['people/Ada.md', '? people ada'])
  })

  it('always ends with the text search', () => {
    expect(quickRows(' no such note ', sources(['a.md']))).toEqual([{ kind: 'search', text: 'no such note' }])
  })
})
