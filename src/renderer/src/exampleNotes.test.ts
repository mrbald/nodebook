import { describe, expect, it } from 'vitest'
import { wikilinkTarget } from '@shared/markdown/wikilink'
import { EXAMPLE_NOTES, FIRST_EXAMPLE } from './exampleNotes'
import { parseMap } from './map/parseMap'

describe('the example notes', () => {
  it('link only to each other, and the first one leads to all of them', () => {
    const linked = (text: string): string[] => [...text.matchAll(/\[\[([^\]]+)\]\]/g)].map((match) => wikilinkTarget(match[1]))
    const names = Object.keys(EXAMPLE_NOTES)
    for (const text of Object.values(EXAMPLE_NOTES)) for (const target of linked(text)) expect(names).toContain(target)
    expect([...new Set(linked(EXAMPLE_NOTES[FIRST_EXAMPLE])), FIRST_EXAMPLE].sort()).toEqual([...names].sort())
  })

  it('have an outline with its relationships', () => {
    const map = parseMap(EXAMPLE_NOTES['Computing.map'])
    expect(map.title).toBe('Computing')
    expect(map.edges.map((edge) => edge.relation)).toEqual(['wrote about', 'designed'])
  })
})
