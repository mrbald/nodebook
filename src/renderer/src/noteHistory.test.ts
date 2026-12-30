import { describe, expect, it } from 'vitest'
import { findStep, keepPlace, NO_HISTORY, renameInHistory, visitNote, type NoteHistory } from './noteHistory'

const visits = (...paths: string[]): NoteHistory => paths.reduce(visitNote, NO_HISTORY)
const paths = (history: NoteHistory): string[] => history.entries.map((entry) => entry.path)
const all = (): boolean => true

describe('note history', () => {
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

  it('follows a renamed folder on Windows, where separators can differ', () => {
    expect(paths(renameInHistory(visits('C:\\v\\old\\a.md'), 'C:\\v/old', 'C:\\v\\new'))).toEqual(['C:\\v\\new\\a.md'])
  })
})
