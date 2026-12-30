import { describe, expect, it } from 'vitest'
import { pictureBytes, pictureFormat, pictureName } from './picture'

describe('pictureName', () => {
  it('keeps an ordinary title', () => {
    expect(pictureName('Ada Lovelace map')).toBe('Ada Lovelace map')
  })

  it('never offers a folder, a hidden file or an empty name', () => {
    expect(pictureName('../../etc/AC\\DC: live?')).toBe('etc AC DC live')
    expect(pictureName('.hidden')).toBe('hidden')
    expect(pictureName(' / ')).toBe('Map')
    expect(pictureName(undefined)).toBe('Map')
  })

  it('shortens a very long title without cutting a character in half', () => {
    expect(pictureName('🗺'.repeat(200))).toBe('🗺'.repeat(120))
  })
})

describe('pictureFormat', () => {
  it('reads the ending the reader chose', () => {
    expect(pictureFormat('/tmp/Map.PNG')).toBe('png')
    expect(pictureFormat('/tmp/Map.svg')).toBe('svg')
    expect(pictureFormat('/tmp/png')).toBe('svg')
  })
})

describe('pictureBytes', () => {
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2])

  it('takes the drawing it asked for', () => {
    expect(pictureBytes('svg', '<svg xmlns="x">é</svg>').toString('utf8')).toBe('<svg xmlns="x">é</svg>')
    expect([...pictureBytes('png', png)]).toEqual([...png])
  })

  it('refuses anything else', () => {
    expect(() => pictureBytes('svg', '#!/bin/sh')).toThrow()
    expect(() => pictureBytes('svg', png)).toThrow()
    expect(() => pictureBytes('png', '<svg ')).toThrow()
    expect(() => pictureBytes('png', Uint8Array.from([1, 2, 3]))).toThrow()
  })
})
