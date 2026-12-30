import { randomUUID } from 'crypto'
import { dialog, ipcMain, type BrowserWindow } from 'electron'
import { statSync } from 'fs'
import { basename } from 'path'
import type { PictureTarget } from '../shared/types'
import { atomicWrite, writeNew } from './diskWrite'
import { pictureBytes, pictureFormat, pictureName, type PictureFormat } from './picture'

/** What is at `path` now, to tell a later file from the one the reader agreed to replace. */
function version(path: string): string {
  const file = statSync(path, { bigint: true, throwIfNoEntry: false })
  return file ? [file.ino, file.size, file.mtimeNs].join(' ') : ''
}

/**
 * Saving a picture of a map takes two calls: `choose` asks the reader where, and
 * `write` receives the finished file. The window draws a PNG only once it is
 * wanted, and never learns the path: it holds a one-time token for it.
 */
export function registerPictureIpc(window: () => BrowserWindow | null): void {
  let chosen: { token: string; path: string; format: PictureFormat; replaces: string } | null = null

  ipcMain.handle('picture:choose', async (_e, name: unknown): Promise<PictureTarget | null> => {
    chosen = null
    const opts: Electron.SaveDialogOptions = {
      title: 'Save picture',
      defaultPath: `${pictureName(name)}.svg`,
      filters: [
        { name: 'SVG picture', extensions: ['svg'] },
        { name: 'PNG picture', extensions: ['png'] }
      ]
    }
    const parent = window()
    const result = parent ? await dialog.showSaveDialog(parent, opts) : await dialog.showSaveDialog(opts)
    if (result.canceled || !result.filePath) return null
    const path = result.filePath
    chosen = { token: randomUUID(), path, format: pictureFormat(path), replaces: version(path) }
    return { token: chosen.token, format: chosen.format }
  })

  ipcMain.handle('picture:write', (_e, token: unknown, data: unknown) => {
    const target = chosen
    if (!target || target.token !== token) throw new Error('Choose where to save the picture again.')
    chosen = null
    const bytes = pictureBytes(target.format, data)
    const { path, replaces } = target
    const saved = replaces ? atomicWrite(path, bytes, () => version(path) === replaces) : writeNew(path, bytes)
    if (!saved) throw new Error(`“${basename(path)}” changed after you chose it, so nothing was saved. Try again.`)
  })
}
