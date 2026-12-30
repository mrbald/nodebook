import { posix, win32 } from 'node:path'
import { describe, expect, it } from 'vitest'
import { vaultRelative } from './vaultListing'

describe('vaultRelative', () => {
  it('uses forward slashes on Windows, where the sidebar would otherwise show one flat list', () => {
    expect(vaultRelative('C:\\Vault', 'C:\\Vault\\Research\\Rail\\Overview.md', win32)).toBe('Research/Rail/Overview.md')
  })

  it('keeps a backslash that is part of a file name elsewhere', () => {
    expect(vaultRelative('/vault', '/vault/notes/a\\b.md', posix)).toBe('notes/a\\b.md')
  })
})
