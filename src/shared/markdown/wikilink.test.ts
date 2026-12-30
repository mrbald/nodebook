import { describe, it, expect } from 'vitest'
import { wikilinkAlias, wikilinkHeading, wikilinkTarget } from './wikilink'

describe('a link in a table, where the bar needs a backslash', () => {
  it('names the same note, heading and text as anywhere else', () => {
    for (const inner of ['Ada#Life|her', 'Ada#Life\\|her']) {
      expect(wikilinkTarget(inner)).toBe('Ada')
      expect(wikilinkHeading(inner)).toBe('Life')
      expect(wikilinkAlias(inner)).toBe('her')
    }
    expect(wikilinkAlias('Ada')).toBeUndefined()
    expect(wikilinkAlias('Ada|')).toBeUndefined()
  })
})

describe('wikilinkHeading', () => {
  it('reads the heading a link names, if any', () => {
    expect(wikilinkHeading('Note#The Part|shown')).toBe('The Part')
    expect(wikilinkHeading('#Here')).toBe('Here')
    expect(wikilinkHeading('Note#C#')).toBe('C#')
    expect(wikilinkHeading('Note|a # b')).toBeUndefined()
    expect(wikilinkHeading('Note#')).toBeUndefined()
  })
})
