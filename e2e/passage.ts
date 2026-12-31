import type { Page } from '@playwright/test'

/** The exact words highlighted in the open note, one line of the note per line. */
export const passageText = (page: Page): Promise<string> =>
  page.locator('.note-content .cm-line:has(.cm-passage)').evaluateAll((lines) => lines.map((line) =>
    [...line.querySelectorAll('.cm-passage')].map((part) => part.textContent).join('')).join('\n'))
