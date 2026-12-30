import { randomUUID } from 'crypto'
import { closeSync, fchmodSync, fsyncSync, linkSync, lstatSync, openSync, renameSync, rmSync, statSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'

/**
 * The one place that writes a reader's files. The whole text first goes to a
 * hidden file beside the real one and only then gets its name. So nobody ever
 * sees half a file, and a write that fails, as on a full disk, changes nothing.
 */
function staged<T>(path: string, data: string | Buffer, publish: (tmp: string) => T): T {
  // A file that only its owner may read stays that way, and so does its new text.
  const there = statSync(path, { throwIfNoEntry: false })
  const mode = there && there.mode & 0o777
  const tmp = join(dirname(path), `.nodebook-write-${randomUUID()}.tmp`)
  try {
    const fd = openSync(tmp, 'wx', mode)
    try {
      if (mode !== undefined) keepMode(fd, mode)
      // Unlike writeSync, this carries on until every byte is written.
      writeFileSync(fd, data)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    return publish(tmp)
  } finally {
    try {
      rmSync(tmp, { force: true })
    } catch {
      // Keep the original error if cleanup also fails.
    }
  }
}

/** The mode at opening can only lose permissions, so the rest is given back here. */
function keepMode(fd: number, mode: number): void {
  try {
    fchmodSync(fd, mode)
  } catch {
    // Some disks have no permissions.
  }
}

/** Replace a file, or make it. `canReplace` has the last word, just before. */
export function atomicWrite(path: string, data: string | Buffer, canReplace?: () => boolean): boolean {
  return staged(path, data, (tmp) => {
    if (canReplace && !canReplace()) return false
    renameSync(tmp, path)
    return true
  })
}

/** Write a new file. False when something already has the name, which then stays. */
export function writeNew(path: string, data: string | Buffer): boolean {
  if (lstatSync(path, { throwIfNoEntry: false })) return false
  return staged(path, data, (tmp) => {
    try {
      linkSync(tmp, path)
      return true
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false
    }
    // Some disks, such as a USB stick, have no links. There an empty file takes the
    // name, which never replaces one, and then gives way to the whole text.
    try {
      closeSync(openSync(path, 'wx'))
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false
      throw err
    }
    const stillEmpty = (): boolean => lstatSync(path, { throwIfNoEntry: false })?.size === 0
    if (!stillEmpty()) return false
    try {
      renameSync(tmp, path)
      return true
    } catch (err) {
      if (stillEmpty()) rmSync(path)
      throw err
    }
  })
}
