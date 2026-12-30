import { expect, it } from 'vitest'
import { editorText } from './noteParser'

it('reads any line ending as one character, and finds each place in the file again', () => {
  const file = 'a\r\nb\rc\n\r\n\r\nd\r'
  const { text, place } = editorText(file)
  expect(text).toBe('a\nb\nc\n\n\nd\n')
  for (let at = 0; at < text.length; at++) {
    const end = file.slice(place(at), place(at + 1))
    expect(text[at] === '\n' ? end.replace(/^(?:\r\n|\r|\n)$/, '\n') : end).toBe(text[at])
  }
  expect(place(text.length)).toBe(file.length)
  expect(editorText('a\nb').place(3)).toBe(3)
})
