import { promises as fs } from 'fs'
import nodePath, { join } from 'path'
import type { MarkdownFile, VaultListing } from '../shared/types'

export const MD_EXT = /\.md$/i

/** A path inside the vault, with `/` on every system: the sidebar splits on it. */
export function vaultRelative(root: string, full: string, path: Pick<typeof nodePath, 'relative' | 'sep'> = nodePath): string {
  return path.relative(root, full).split(path.sep).join('/')
}

/** Walk the vault for markdown files AND directories (so empty folders show). */
export async function scanVault(root: string, signal?: AbortSignal): Promise<VaultListing> {
  const files: MarkdownFile[] = []
  const dirs: string[] = []

  async function walk(dir: string): Promise<void> {
    const entries = await fs.readdir(dir, { withFileTypes: true })
    for (const entry of entries) {
      signal?.throwIfAborted()
      // Skip dotfiles/dirs — this covers .nodebook/ and .git/ explicitly.
      if (entry.name.startsWith('.')) continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        dirs.push(vaultRelative(root, full))
        await walk(full)
      } else if (entry.isFile() && MD_EXT.test(entry.name)) {
        files.push({ path: full, name: entry.name.replace(MD_EXT, ''), rel: vaultRelative(root, full) })
      }
    }
  }

  await walk(root)
  files.sort((a, b) => a.rel.localeCompare(b.rel))
  dirs.sort((a, b) => a.localeCompare(b))
  return { files, dirs }
}
