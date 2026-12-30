import { randomUUID } from 'node:crypto'
import { constants, promises as fs } from 'node:fs'
import { BrowserWindow, dialog, ipcMain } from 'electron'
import type { BookExportPreview, BookExportOptions } from '../../shared/bookExchange'
import { BOOK_ARCHIVE_LIMIT, decodeBook, encodeBook, type BookBundle } from './bookArchive'
import { atomicWrite } from './artifact'
import { noteName } from './link'
import { exportReading, importReading, readingProvenance } from './bookTransfer'

type Context = { root: string; owner: object }
export function registerBookIpc(context: () => Context | null, window: () => BrowserWindow | null): () => void {
  let preview: { token: string; owner: object; bundle: BookBundle } | undefined
  let revision = 0
  const clear = (): void => { preview = undefined; revision++ }
  const current = (): Context => {
    const ctx = context()
    if (!ctx) throw new Error('Open a vault first.')
    return ctx
  }
  const stillOpen = (ctx: Context): void => {
    if (context()?.owner !== ctx.owner) throw new Error('The vault changed. Open the distilled notes again.')
  }

  ipcMain.handle('book:provenance', (_e, id: string) => readingProvenance(current().root, id))
  ipcMain.handle('book:exportPreview', async (_e, id: string, options: BookExportOptions): Promise<BookExportPreview> => {
    const ctx = current()
    clear()
    const request = revision
    if (!options || typeof options.includeSource !== 'boolean' || typeof options.includeFigures !== 'boolean' ||
      (options.includeFocus !== undefined && typeof options.includeFocus !== 'boolean') ||
      (options.title !== undefined && (typeof options.title !== 'string' || !options.title.trim() || options.title.length > 4096 || /[\r\n\0]/.test(options.title)))) throw new Error('Invalid export options.')
    const bundle = await exportReading(ctx.root, id, options)
    stillOpen(ctx)
    if (request !== revision) throw new Error('The export preview changed.')
    const token = randomUUID()
    preview = { token, owner: ctx.owner, bundle }
    return { token, canIncludeFocus: bundle.canIncludeFocus, ...bundle.book, images: bundle.images }
  })
  ipcMain.handle('book:exportDiscard', (_e, token: string) => {
    if (preview?.token === token) clear()
  })
  ipcMain.handle('book:exportSave', async (_e, token: string) => {
    const ctx = current()
    const approved = preview
    if (!approved || approved.owner !== ctx.owner || approved.token !== token) throw new Error('Review the notes again before saving.')
    const filename = noteName(approved.bundle.book.title).replace(/^\.+/, '').trim() || 'Distilled notes'
    const opts = { title: 'Save distilled notes', defaultPath: `${filename}.nbbook`,
      filters: [{ name: 'Nodebook distilled notes', extensions: ['nbbook'] }] }
    const parent = window()
    const result = parent ? await dialog.showSaveDialog(parent, opts) : await dialog.showSaveDialog(opts)
    if (result.canceled || !result.filePath) return false
    stillOpen(ctx)
    if (preview !== approved) throw new Error('The export preview changed.')
    atomicWrite(result.filePath, Buffer.from(encodeBook(approved.bundle)))
    clear()
    return true
  })
  ipcMain.handle('book:import', async () => {
    const ctx = current()
    const opts: Electron.OpenDialogOptions = { title: 'Open distilled notes', properties: ['openFile'],
      filters: [{ name: 'Nodebook distilled notes', extensions: ['nbbook'] }] }
    const parent = window()
    const result = parent ? await dialog.showOpenDialog(parent, opts) : await dialog.showOpenDialog(opts)
    if (result.canceled || !result.filePaths[0]) return null
    stillOpen(ctx)
    const file = await fs.open(result.filePaths[0], constants.O_RDONLY | constants.O_NONBLOCK)
    let bytes: Buffer
    try {
      const stat = await file.stat()
      if (!stat.isFile() || stat.size > BOOK_ARCHIVE_LIMIT || stat.size < 22) throw new Error('Invalid .nbbook file size.')
      bytes = Buffer.allocUnsafe(stat.size)
      let offset = 0
      while (offset < bytes.length) {
        const part = await file.read(bytes, offset, bytes.length - offset, offset)
        if (!part.bytesRead) throw new Error('The selected file changed while opening it.')
        offset += part.bytesRead
      }
      if ((await file.stat()).size !== stat.size) throw new Error('The selected file changed while opening it.')
    } finally { await file.close() }
    stillOpen(ctx)
    return importReading(ctx.root, decodeBook(bytes))
  })
  return clear
}
