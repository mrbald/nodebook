/** What a rejected main-process call said, without Electron's prefix. */
export const ipcMessage = (err: unknown): string => err instanceof Error
  ? err.message.replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '') : String(err)
