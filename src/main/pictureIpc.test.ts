import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { PictureTarget } from '../shared/types'
import { registerPictureIpc } from './pictureIpc'

type Handler = (event: null, ...args: unknown[]) => unknown
const electron = vi.hoisted(() => ({ handlers: new Map<string, unknown>(), path: '' }))
vi.mock('electron', () => ({
  ipcMain: { handle: (name: string, handler: unknown) => electron.handlers.set(name, handler) },
  dialog: { showSaveDialog: async () => ({ canceled: false, filePath: electron.path }) }
}))
const call = (name: string, ...args: unknown[]): unknown => (electron.handlers.get(name) as Handler)(null, ...args)
const choose = async (): Promise<string> => ((await call('picture:choose', 'Map')) as PictureTarget).token

let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nodebook-picture-'))
  electron.path = join(dir, 'Map.svg')
  registerPictureIpc(() => null)
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

it('replaces the file the reader chose, once', async () => {
  writeFileSync(electron.path, 'old')
  const token = await choose()
  call('picture:write', token, '<svg />')
  expect(readFileSync(electron.path, 'utf8')).toBe('<svg />')
  expect(() => call('picture:write', token, '<svg />')).toThrow('Choose where')
})

it('leaves a file that came or changed after the reader chose', async () => {
  let token = await choose()
  writeFileSync(electron.path, 'theirs')
  expect(() => call('picture:write', token, '<svg />')).toThrow('changed after you chose it')
  expect(readFileSync(electron.path, 'utf8')).toBe('theirs')

  token = await choose()
  writeFileSync(electron.path, 'theirs, longer')
  expect(() => call('picture:write', token, '<svg />')).toThrow('changed after you chose it')
  expect(readFileSync(electron.path, 'utf8')).toBe('theirs, longer')
  expect(readdirSync(dir)).toEqual(['Map.svg'])
})
