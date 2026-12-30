import { randomUUID } from 'crypto'
import { dialog, ipcMain, type BrowserWindow } from 'electron'
import type { PictureTarget } from '../shared/types'
import { atomicWrite } from './distill/artifact'
import { pictureBytes, pictureFormat, pictureName, type PictureFormat } from './picture'

/**
 * Saving a picture of a map takes two calls: `choose` asks the reader where, and
 * `write` receives the finished file. The window draws a PNG only once it is
 * wanted, and never learns the path: it holds a one-time token for it.
 */
export function registerPictureIpc(window: () => BrowserWindow | null): void {
  let chosen: { token: string; path: string; format: PictureFormat } | null = null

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
    chosen = { token: randomUUID(), path: result.filePath, format: pictureFormat(result.filePath) }
    return { token: chosen.token, format: chosen.format }
  })

  ipcMain.handle('picture:write', (_e, token: unknown, data: unknown) => {
    const target = chosen
    if (!target || target.token !== token) throw new Error('Choose where to save the picture again.')
    chosen = null
    atomicWrite(target.path, pictureBytes(target.format, data))
  })
}
