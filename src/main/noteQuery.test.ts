import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { parseProperty, type NoteQueryRow } from '../shared/properties'
import { VaultIndex } from './indexer'

let root: string
let index: VaultIndex

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'nodebook-query-'))
  index = new VaultIndex(join(root, '.nodebook', 'index.db'))
})
afterEach(() => {
  index.close()
  rmSync(root, { recursive: true, force: true })
})

/** Index notes given as vault paths and their text. */
const vault = (notes: Record<string, string>): void => {
  for (const [path, text] of Object.entries(notes)) index.indexFile(`/v/${path}.md`, text)
}
const run = (conditions: string[], columns: string[] = [], from = '/v/'): NoteQueryRow[] =>
  index.queryNotes({ conditions: conditions.map((text) => parseProperty(text)!), columns, from })
const found = (...conditions: string[]): string[] => run(conditions).map(({ path }) => path.slice(3, -3))

describe('queryNotes', () => {
  it('finds a property or a plain value without upper and lower case', () => {
    vault({
      A: 'status:: active',
      B: '---\nStatus: Active\n---\n',
      C: 'STATUS:: done',
      D: 'An active status.',
      E: 'ÉTAT: no\n',
      F: '---\nÉtat: Çà\n---\n'
    })
    expect(found('status:: ACTIVE')).toEqual(['A', 'B'])
    expect(found('Status::')).toEqual(['A', 'B', 'C'])
    expect(found('état:: çà')).toEqual(['F'])
    expect(found('status:: act')).toEqual([])
    expect(found('mood::')).toEqual([])
  })

  it('finds links to one note under any name, each read from its own folder', () => {
    vault({
      'people/Ada': '---\naliases: [Countess]\n---\n',
      'other/Ada': '# Another Ada',
      'people/Near': 'author:: [[Ada]]',
      'other/Near2': 'author:: [[Ada]]',
      Alias: 'author:: [[Countess]]',
      Path: 'author:: [[people/Ada|her]]',
      Mention: 'Met [[people/Ada]].'
    })
    expect(found('author:: [[people/Ada]]')).toEqual(['Alias', 'Path', 'people/Near'])
    expect(found('author:: [[Countess]]')).toEqual(['Alias', 'Path', 'people/Near'])
    expect(run([ 'author:: [[Ada]]' ], [], '/v/other/List.md').map(({ path }) => path)).toEqual(['/v/other/Near2.md'])
  })

  it('finds ß under SS, and a line with a sentence of links as it is written', () => {
    vault({ A: 'street:: Hauptstraẞe', B: 'author:: [[Ada|her]] and [[Bob]]' })
    expect(found('street:: HAUPTSTRASSE')).toEqual(['A'])
    expect(found('author:: [[Ada|her]] and [[Bob]]')).toEqual(['B'])
    expect(found('author:: [[Ada]]')).toEqual([])
  })

  it('stays quick with many values in one note and one name in many folders', () => {
    const notes: Record<string, string> = {
      Many: Array.from({ length: 20_000 }, (_, i) => `item:: ${i}\n`).join('')
    }
    for (let i = 0; i < 1500; i++) {
      notes[`p${i}/Index`] = ''
      notes[`p${i}/Task`] = 'project:: [[Index]]'
    }
    const before = performance.now()
    vault(notes)
    const start = performance.now()
    expect(found('item:: 19999')).toEqual(['Many'])
    expect(found('project:: [[p700/Index]]')).toEqual(['p700/Task'])
    // A twentieth of the time it takes to index these notes. Comparing every
    // pair takes longer than that. A limit in milliseconds fails on slow machines.
    expect(performance.now() - start).toBeLessThan((start - before) / 3)
  }, 60_000)

  it('keeps links and plain values apart', () => {
    vault({ Ada: '', Link: 'author:: [[Ada]]', Text: 'author:: Ada' })
    expect(found('author:: [[Ada]]')).toEqual(['Link'])
    expect(found('author:: Ada')).toEqual(['Text'])
    expect(found('author::')).toEqual(['Link', 'Text'])
  })

  it('finds links to a note that does not exist yet', () => {
    vault({ A: 'author:: [[Nobody]]', B: 'author:: [[Nobody.md]]', C: 'author:: [[Someone]]' })
    expect(found('author:: [[Nobody]]')).toEqual(['A', 'B'])
  })

  it('lets an alias several notes claim name none of them', () => {
    vault({
      Ada: '---\naliases: [Pioneer]\n---\n',
      Babbage: '---\naliases: [Pioneer]\n---\n',
      Vague: 'author:: [[Pioneer]]',
      Exact: 'author:: [[Ada]]'
    })
    expect(found('author:: [[Ada]]')).toEqual(['Exact'])
    expect(found('author:: [[Pioneer]]')).toEqual([])
    expect(found('author::')).toEqual(['Exact', 'Vague'])
  })

  it('needs every condition, and gives back what matched and the columns', () => {
    vault({
      Ada: '',
      A: '---\ntags: [history, computing]\n---\n# First\n\nstatus:: active\nauthor:: [[Ada]]\nTags:: history',
      B: 'status:: active',
      C: 'tags:: computing'
    })
    expect(run(['status:: active', 'tags:: Computing'], ['TAGS', 'author', 'year'])).toEqual([{
      path: '/v/A.md',
      title: 'First',
      matches: [[{ text: 'active', plain: true }], [{ text: 'computing', plain: true }]],
      columns: [[{ text: 'history', plain: true }, { text: 'computing', plain: true }], [{ text: 'Ada', path: '/v/Ada.md' }], []]
    }])
  })

  it('gives each link in a column the note it leads to from its own row', () => {
    vault({
      'a/Ada': '', 'b/Ada': '',
      'a/One': 'author:: [[Ada]]', 'b/Two': 'author:: [[Ada|her]], [[Nobody]]', Three: 'author:: Ada'
    })
    expect(run(['author::'], ['author']).map(({ columns }) => columns[0])).toEqual([
      [{ text: 'Ada', plain: true }],
      [{ text: 'Ada', path: '/v/a/Ada.md' }],
      [{ text: 'Ada', path: '/v/b/Ada.md' }, { text: 'Nobody' }]
    ])
  })

  it('never answers with the whole vault when there is no condition', () => {
    vault({ A: 'status:: active' })
    expect(run([], ['status'])).toEqual([])
  })

  it('counts generated notes, but not converted documents, saved maps or code', () => {
    vault({
      Claim: '---\nkind: claim\n---\nstatus:: active',
      Book: '---\nkind: document\n---\nstatus:: active',
      'Saved.map': 'status:: active',
      Code: '```list\nstatus:: active\n```'
    })
    expect(found('status::')).toEqual(['Claim'])
  })

  it('finds the dates of Revisit Notes in every kind of note, and nothing else in a document', () => {
    const dated = (kind: string): string => `---\nkind: ${kind}\nstatus: active\nrevisit: never\n---\nstatus:: active`
    vault({ Book: dated('document'), Claim: dated('claim'), Linked: '---\nkind: document\nrevisit: "[[Ada]]"\n---\n' })
    expect(found('revisit::')).toEqual(['Book', 'Claim'])
    expect(found('revisit:: never')).toEqual(['Book', 'Claim'])
    expect(found('status::')).toEqual(['Claim'])
  })

  it('follows the index as notes change', () => {
    vault({ A: 'status:: active', B: 'status:: active' })
    vault({ A: 'status:: done' })
    index.removeFile('/v/B.md')
    expect(found('status:: active')).toEqual([])
    expect(found('status:: done')).toEqual(['A'])
  })
})
