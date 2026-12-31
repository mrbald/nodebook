import { lstatSync, realpathSync } from 'node:fs'
import { dirname, resolve, relative, sep } from 'path'

/** A name as one safe path segment, or null. A leading dot would hide the
 *  result from the sidebar. */
export function validName(name: string): string | null {
  const n = name.trim()
  return !n || n.startsWith('.') || /[/\\]/.test(n) ? null : n
}

/**
 * True only if `p` — after resolving `.`/`..` segments — is `root` or strictly
 * inside it. Resolving first is the security fix: a raw prefix check passes
 * `/vault/../../etc/passwd`. `root` must already be canonical (it is
 * realpath'd at vault pick/create).
 */
export function withinRoot(root: string, p: string): boolean {
  const r = resolve(p)
  const prefix = root.endsWith(sep) ? root : root + sep
  return r === root || r.startsWith(prefix)
}

/** Anything at `p`, including a symbolic link that leads nowhere. */
export function occupied(p: string): boolean {
  return lstatSync(p, { throwIfNoEntry: false }) !== undefined
}

/** Is there a file at `p`, spelled exactly so? macOS and Windows also find
 *  `ada.md` under `Ada.md`, so ask the disk for its own spelling. */
export function fileNamed(root: string, p: string): boolean {
  try {
    return lstatSync(p).isFile() &&
      relative(realpathSync.native(root), realpathSync.native(p)) === relative(root, p)
  } catch {
    return false
  }
}

/**
 * True if `p`, which need not exist yet, lies inside `root` without passing
 * through a symbolic link. Such a link can lead out of the vault, and the
 * sidebar shows nothing behind one. `root` must be canonical.
 *
 * A path with `..` is refused. After a symbolic link the disk goes up from
 * where the link leads, so tidying the path first would check another place.
 */
export function reallyWithinRoot(root: string, p: string): boolean {
  if (p.split(/[/\\]/).includes('..')) return false
  let existing = resolve(p)
  while (withinRoot(root, existing) && !occupied(existing)) existing = dirname(existing)
  try {
    return withinRoot(root, existing) && realpathSync(existing) === existing
  } catch {
    return false // a link that leads nowhere
  }
}

/**
 * Chokidar ignore predicate for a vault: ignore dot-files/dirs *inside* the
 * vault (.nodebook/, .git/, …). The test runs on the path relative to the
 * vault root — testing the absolute path would silently kill the watcher for
 * a vault under a dotted ancestor (e.g. ~/.local/share/notes).
 */
export function ignoredInVault(root: string): (p: string) => boolean {
  return (p: string) => /(^|[/\\])\.[^/\\]/.test(relative(root, p))
}

export function vaultRootIdentity(root: string): string | undefined {
  try {
    const stat = lstatSync(root, { bigint: true })
    if (stat.isDirectory()) return `${stat.dev}:${stat.ino}`
  } catch {
    // The current vault disappeared.
  }
  return undefined
}

export function checkVaultRoot(root: string, identity?: string): string {
  const current = vaultRootIdentity(root)
  if (!current || (identity && current !== identity)) throw new Error('The vault folder changed. Open it again.')
  return current
}
