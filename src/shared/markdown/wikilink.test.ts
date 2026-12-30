import { describe, it, expect } from 'vitest'
import { wikilinkHeading } from './wikilink'

describe('wikilinkHeading', () => {
  it('reads the heading a link names, if any', () => {
    expect(wikilinkHeading('Note#The Part|shown')).toBe('The Part')
    expect(wikilinkHeading('#Here')).toBe('Here')
    expect(wikilinkHeading('Note#C#')).toBe('C#')
    expect(wikilinkHeading('Note|a # b')).toBeUndefined()
    expect(wikilinkHeading('Note#')).toBeUndefined()
  })
})
