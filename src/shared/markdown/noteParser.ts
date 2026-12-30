import { GFM, parser } from '@lezer/markdown'
import { WikilinkExtension } from './wikilink'

/** Reads Markdown exactly as the editor does, tables included. What looks like a
 *  link on screen is then a link for the index and for renames, and code is not. */
export const noteParser = parser.configure([GFM, WikilinkExtension])
