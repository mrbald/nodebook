import { randomUUID } from 'crypto'
import { closeSync, constants, copyFileSync, fsyncSync, linkSync, lstatSync, openSync, renameSync, rmSync, writeFileSync } from 'fs'
import { dirname, join } from 'path'

/**
 * The one place that writes a reader's files. The whole text first goes to a
 * hidden file beside the real one and only then gets its name. So nobody ever
 * sees half a file, and a write that fails, as on a full disk, changes nothing.
 */
function staged<T>(path: string, data: string | Buffer, publish: (tmp: string) => T): T {
  const tmp = join(dirname(path), `.nodebook-write-${randomUUID()}.tmp`)
  try {
    const fd = openSync(tmp, 'wx')
    try {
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
    // Some disks, such as a USB stick, have no links. A copy also never replaces a file.
    try {
      copyFileSync(tmp, path, constants.COPYFILE_EXCL)
      return true
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'EEXIST') return false
      throw err
    }
  })
}
