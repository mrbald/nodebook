import { describe, expect, it } from 'vitest'
import {
  coverNote, findAsk, findStep, forgetAsk, goToEntry, keepPlace, NO_HISTORY, renameInHistory, uncoverNote, visitFromAsk,
  visitNote, type NoteHistory
} from './noteHistory'

const visits = (...paths: string[]): NoteHistory => paths.reduce(visitNote, NO_HISTORY)
const paths = (history: NoteHistory): string[] => history.entries.map((entry) => entry.path)
const all = (): boolean => true

describe('note history', () => {
  it('forgets the way back to an answer that a new question replaced', () => {
    const beta = visitFromAsk(visits('/start'), '/beta')
    // Back to Ask, a new question, and its citation.
    const delta = visitFromAsk(forgetAsk(coverNote(beta, 0)), '/delta')
    expect(findAsk(delta, '/delta', all)).toBe(0)
    // From a note opened earlier, no other answer is left to go back to.
    const both = visitFromAsk(forgetAsk(beta), '/delta')
    expect(paths(both)).toEqual(['/start', '/beta', '/delta'])
    expect(findAsk({ ...both, index: 1 }, '/beta', all)).toBeNull()
    expect(findStep({ ...both, index: 1 }, -1, '/beta', all)).toBe(0)
  })

  it('adds each note, but not the current one again', () => {
    const history = visits('/a', '/b', '/b', '/a')
    expect(paths(history)).toEqual(['/a', '/b', '/a'])
    expect(history.index).toBe(2)
    expect(history.recent).toEqual(['/a', '/b'])
  })

  it('drops the forward notes when a new one opens, and keeps them recent', () => {
    const history = visitNote({ ...visits('/a', '/b', '/c'), index: 0 }, '/d')
    expect(paths(history)).toEqual(['/a', '/d'])
    expect(history.recent).toEqual(['/d', '/c', '/b', '/a'])
  })

  it('steps both ways and stops at the ends', () => {
    const history = { ...visits('/a', '/b', '/c'), index: 1 }
    expect(findStep(history, -1, '/b', all)).toBe(0)
    expect(findStep(history, 1, '/b', all)).toBe(2)
    expect(findStep({ ...history, index: 0 }, -1, '/a', all)).toBeNull()
    expect(findStep({ ...history, index: 2 }, 1, '/c', all)).toBeNull()
    expect(findStep(NO_HISTORY, -1, null, all)).toBeNull()
  })

  it('skips deleted notes, and copies of the shown note around them', () => {
    const history = visits('/a', '/b', '/gone', '/b')
    expect(findStep(history, -1, '/b', (path) => path !== '/gone')).toBe(0)
  })

  it('goes back to the note a map or Settings covers', () => {
    expect(findStep(visits('/a', '/b'), -1, null, all)).toBe(1)
  })

  it('keeps a place only for the current note', () => {
    const history = visits('/a', '/b')
    expect(keepPlace(history, '/b', { anchor: 3, head: 5 }).entries[1].place).toEqual({ anchor: 3, head: 5 })
    expect(keepPlace(history, '/a', { anchor: 3, head: 5 })).toBe(history)
  })

  it('follows a renamed note and its place', () => {
    const history = renameInHistory(keepPlace(visits('/v/a.md'), '/v/a.md', { anchor: 1, head: 1 }), '/v/a.md', '/v/z.md')
    expect(history.entries).toEqual([{ path: '/v/z.md', place: { anchor: 1, head: 1 } }])
    expect(history.recent).toEqual(['/v/z.md'])
  })

  it('follows every note in a renamed folder, but not a folder that starts the same', () => {
    const history = renameInHistory(visits('/v/old/a.md', '/v/old/in/b.md', '/v/older/c.md'), '/v/old', '/v/new')
    expect(paths(history)).toEqual(['/v/new/a.md', '/v/new/in/b.md', '/v/older/c.md'])
  })

  it('forgets a deleted note when another one takes its name', () => {
    const history = renameInHistory(visits('/v/a.md', '/v/b.md', '/v/c.md', '/v/d.md'), '/v/d.md', '/v/b.md')
    expect(history).toEqual({
      entries: [{ path: '/v/a.md' }, { path: '' }, { path: '/v/c.md' }, { path: '/v/b.md' }], index: 3,
      recent: ['/v/b.md', '/v/c.md', '/v/a.md']
    })
    expect(findStep({ ...history, index: 2 }, -1, '/v/c.md', (path) => path !== '')).toBe(0)
  })

  it('keeps the notes between when a closing map uncovers a later one', () => {
    const history = coverNote(visits('/a', '/b', '/c'), 0)
    expect(visitNote(uncoverNote(history, '/c'), '/c')).toMatchObject({ entries: history.entries, index: 2 })
    expect(uncoverNote(history, '/a').index).toBe(0)
    expect(uncoverNote(history, '/new').index).toBe(0)
  })

  it('uncovers the visit the reader left, not another visit to the same note', () => {
    const twice = visits('/a', '/b', '/c', '/b')
    expect(uncoverNote(coverNote({ ...twice, index: 1 }, 0), '/b').index).toBe(1)
    expect(uncoverNote(coverNote(twice, 0), '/b').index).toBe(3)
    // The map was opened from the first visit to the same note.
    expect(uncoverNote(coverNote(visits('/a', '/b', '/a'), 0), '/a').index).toBe(2)
    // Going somewhere from the map ends what it covered.
    expect(uncoverNote(goToEntry(coverNote(twice, 0), 0), '/b').index).toBe(0)
    expect(uncoverNote(visitNote(coverNote(visits('/a', '/b', '/a'), 0), '/a'), '/a').index).toBe(0)
  })

  it('follows a renamed folder on Windows, where separators can differ', () => {
    expect(paths(renameInHistory(visits('C:\\v\\old\\a.md'), 'C:\\v/old', 'C:\\v\\new'))).toEqual(['C:\\v\\new\\a.md'])
  })
})

describe('Ask in the note history', () => {
  const cited = visitFromAsk(visits('/a'), '/b')

  it('comes before the note a citation opened, and covers the note before it', () => {
    // The editor then reports the same note on screen.
    const history = keepPlace(visitNote(cited, '/b'), '/b', { anchor: 1, head: 1 })
    expect(paths(history)).toEqual(['/a', '/b'])
    expect(findAsk(history, '/b', all)).toBe(0)
    expect(findAsk(visitFromAsk(NO_HISTORY, '/b'), '/b', all)).toBe(-1)
    const back = coverNote(history, 0)
    expect(findAsk(back, null, all)).toBeNull()
    expect(findStep(back, -1, null, all)).toBe(0)
    expect(findStep(back, 1, null, all)).toBe(1)
    expect(findAsk(goToEntry(back, 1), '/b', all)).toBe(0)
  })

  it('waits until Back has been through the notes opened from the cited one', () => {
    const history = visitNote(cited, '/c')
    expect(findAsk(history, '/c', all)).toBeNull()
    expect(findStep(history, -1, '/c', all)).toBe(1)
  })

  it('is not lost with a deleted note, and follows a renamed one', () => {
    expect(findAsk(visitNote(cited, '/c'), '/c', (path) => path !== '/b')).toBe(0)
    expect(findAsk(cited, null, (path) => path !== '/b')).toBe(0)
    expect(findAsk(renameInHistory(cited, '/b', '/z'), '/z', all)).toBe(0)
  })

  it('leads out again when the citation opened the note Ask covered', () => {
    const history = visitFromAsk(visits('/a'), '/a')
    expect(findAsk(history, '/a', all)).toBe(0)
    const back = coverNote(history, 0)
    expect(findStep(back, -1, null, all)).toBe(0)
    const first = goToEntry(back, 0)
    expect(findAsk(first, '/a', all)).toBeNull()
    // Forward leads to the citation again, and ends there.
    expect(findStep(first, 1, '/a', all)).toBe(1)
    expect(findStep(goToEntry(first, 1), 1, '/a', all)).toBeNull()
    expect(findStep(goToEntry(first, 1), -1, '/a', all)).toBeNull()
  })

  it('drops the notes ahead when a citation is followed after Back', () => {
    const history = visitFromAsk(coverNote(cited, 0), '/c')
    expect(history).toMatchObject({ entries: [{ path: '/a' }, { path: '/c', fromAsk: true }], index: 1 })
    expect(findAsk(history, '/c', all)).toBe(0)
  })
})
