import { createHash } from 'node:crypto'
import type { BookPromptTemplate, ModelStage } from '../../shared/bookExchange'
import { extractionPrompt, formatExtractionChunk } from './extract'
import { JSON_REPAIR_REPLY_LIMIT, JSON_REPAIR_USER } from './jsonRepair'
import { formatRegistryTitle, REGISTRY_HEADER } from './registry'
import { formatThemeGroup, formatThemeMember, themeNamingPromptV1 } from './themes'

function receipt(prompt: { system: string; user: string }): BookPromptTemplate {
  const repair = {
    assistant: `{{PRIOR_REPLY_PREFIX_UP_TO_${JSON_REPAIR_REPLY_LIMIT}_UTF16_CODE_UNITS}}`,
    user: JSON_REPAIR_USER
  }
  const sha256 = createHash('sha256').update(JSON.stringify([
    prompt.system, prompt.user, repair.assistant, repair.user
  ])).digest('hex')
  return { ...prompt, repair, sha256 }
}

// The public representation runs the built-in formatters with fixed slots only.
function extractionTemplate(version: 1 | 2 | 3): BookPromptTemplate {
  return receipt(extractionPrompt(formatExtractionChunk({
    chunkId: '{{CHUNK_ID}}', heading: '{{OPTIONAL_HEADING}}', text: '{{SOURCE_CHUNK_TEXT}}'
  }), {
    registry: [REGISTRY_HEADER, formatRegistryTitle('{{GROUNDED_TITLE}}')].join('\n'),
    focus: '{{OPTIONAL_READING_FOCUS}}'
  }, version))
}

const extractionV1 = extractionTemplate(1)
const extractionV2 = extractionTemplate(2)
const extractionV3 = extractionTemplate(3)
const themeNamingV1 = receipt(themeNamingPromptV1(formatThemeGroup('{{GROUP_INDEX}}', [
  formatThemeMember('{{MEMBER_TITLE}}', '{{OPTIONAL_MEMBER_SUMMARY}}')
]), '{{GROUP_COUNT}}'))

export function publicPromptTemplate(
  stage: ModelStage, version: unknown, supplied?: BookPromptTemplate, recordedHash?: unknown
): BookPromptTemplate | undefined {
  const known = stage === 'extraction' ? (version === 1 ? extractionV1 : version === 2 ? extractionV2 : version === 3 ? extractionV3 : undefined) :
    stage === 'theme-naming' && version === 1 ? themeNamingV1 : undefined
  if (!known) return undefined
  if (recordedHash !== undefined && recordedHash !== known.sha256) return undefined
  if (supplied !== undefined && (
    supplied?.sha256 !== known.sha256 || supplied.system !== known.system || supplied.user !== known.user ||
    supplied.repair?.assistant !== known.repair.assistant || supplied.repair?.user !== known.repair.user
  )) return undefined
  return { ...known, repair: { ...known.repair } }
}
