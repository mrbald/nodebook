import { useId, useRef, useState, type ReactNode } from 'react'
import { chatPlace, fileApiKey, keepKeyPlace, parseSettings, setSetting } from '@shared/settings'
import type { Settings } from '@shared/types'
import { chatDestination } from './chatDestination'
import { getTheme, THEME_NAMES } from './editor/themes'
import { journalPage } from './journal'
import { MODE_OPTIONS } from './viewModes'

const FONT_SIZE = { min: 8, max: 40 }
const PAUSES = [0, 1000, 2000, 5000, 10000, 30000]

type Provider = Settings['talk']['chat']['provider']
const PROVIDERS: { label: string; options: [Provider, string][] }[] = [
  { label: 'On this computer, unless you change the address', options: [['ollama', 'Ollama']] },
  {
    label: 'Sends text off this computer',
    options: [['anthropic', 'Anthropic API'], ['codex-cli', 'Codex'], ['claude-cli', 'Claude Code']]
  },
  {
    label: 'Depends on what you enter',
    options: [['openai-compat', 'OpenAI-compatible server'], ['cli', 'Your own command']]
  }
]

/** The providers that can take an API key. */
const KEYED = new Set<Provider>(['anthropic', 'openai-compat', 'ollama'])

/** `solarized-light` as Solarized Light. */
const themeLabel = (name: string): string =>
  name.split('-').map((word) => word[0].toUpperCase() + word.slice(1)).join(' ')

const pauseLabel = (ms: number): string =>
  ms === 0 ? 'Off' : ms === 1000 ? 'After 1 second' : `After ${ms / 1000} seconds`

interface ControlIds { id: string; 'aria-describedby'?: string }

function Row({ label, hint, refused, children }: {
  label: string
  hint?: ReactNode
  refused: boolean
  children: (ids: ControlIds) => ReactNode
}): React.JSX.Element {
  const id = useId()
  const described = [hint && `${id}-hint`, refused && `${id}-refused`].filter(Boolean).join(' ')
  return (
    <div className="setting">
      <label htmlFor={id}>{label}</label>
      <div className="setting-control">
        {children({ id, 'aria-describedby': described || undefined })}
        {hint && <p id={`${id}-hint`} className="setting-hint">{hint}</p>}
        {refused && <p id={`${id}-refused`} className="setting-refused" role="alert">Change this one in the file.</p>}
      </div>
    </div>
  )
}

/** A field that keeps what is typed until the reader leaves it. Then it shows
 *  the value in force, which is the default when the typed one means nothing. */
function Field({ value, onInput, onDone, ...input }: {
  value: string
  onInput: (value: string) => void
  onDone: () => void
} & ControlIds & Pick<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'min' | 'max'>): React.JSX.Element {
  const [typed, setTyped] = useState<string | null>(null)
  return (
    <input
      type="text"
      autoComplete="off"
      spellCheck={false}
      {...input}
      value={typed ?? value}
      onChange={(e) => {
        setTyped(e.target.value)
        onInput(e.target.value)
      }}
      onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) onDone() }}
      onBlur={() => {
        // Only passing through saves nothing.
        if (typed !== null) onDone()
        setTyped(null)
      }}
    />
  )
}

/**
 * The common settings as a form. The text of the settings file is the only
 * state: `parseSettings` says what it means and `setSetting` changes a value in it.
 */
export function SettingsForm({ initialDoc, onChange, onSave }: {
  initialDoc: string
  onChange: (text: string) => void
  onSave: () => void
}): React.JSX.Element {
  const id = useId()
  const [text, setText] = useState(initialDoc)
  const [refused, setRefused] = useState<string | null>(null)
  const { editor, theme, journal, talk } = parseSettings(text)
  const { chat } = talk

  const take = (name: string, wanted: string | null): void => {
    const next = wanted && keepKeyPlace(text, wanted)
    setRefused(next === null ? name : null)
    if (next === null || next === text) return
    setText(next)
    onChange(next)
  }
  const change = (table: string, key: string, value: string | number | boolean): void =>
    take(`${table}.${key}`, setSetting(text, table, key, value))
  /** For a control that has a whole value at once. */
  const choose = (table: string, key: string, value: string | number | boolean): void => {
    change(table, key, value)
    onSave()
  }

  /** What each provider had while this form is open. A model, an address or a
   *  command of one means nothing to another, and could get the reader's text. */
  const had = useRef(new Map<Provider, Pick<typeof chat, 'model' | 'baseUrl' | 'command'>>())
  const last = useRef(chat.provider)
  const inFile = fileApiKey(text)
  const chooseProvider = (provider: Provider): void => {
    if (chat.provider !== 'none') last.current = chat.provider
    const { model, baseUrl, command } = chat
    had.current.set(last.current, { model, baseUrl, command })
    let next = setSetting(text, 'talk.chat', 'provider', provider)
    // Turning answers off leaves the rest as it is. Nobody knows whose it was once the form has closed.
    if (provider !== 'none' && provider !== last.current) {
      const own = had.current.get(provider) ?? { model: '', baseUrl: '', command: '' }
      for (const key of ['model', 'baseUrl', 'command'] as const) {
        if (next !== null && chat[key] !== own[key]) next = setSetting(next, 'talk.chat', key, own[key])
      }
    }
    take('talk.chat.provider', next)
    onSave()
  }

  const check = (table: string, key: string, label: string, checked: boolean, hint?: ReactNode): React.JSX.Element => (
    <Row label={label} hint={hint} refused={refused === `${table}.${key}`}>
      {(ids) => (
        <input {...ids} type="checkbox" checked={checked} onChange={(e) => choose(table, key, e.target.checked)} />
      )}
    </Row>
  )
  const field = (table: string, key: string, label: string, value: string, hint?: ReactNode): React.JSX.Element => (
    <Row key={`${chat.provider}.${key}`} label={label} hint={hint} refused={refused === `${table}.${key}`}>
      {(ids) => <Field {...ids} value={value} onInput={(typed) => change(table, key, typed.trim())} onDone={onSave} />}
    </Row>
  )
  const themeRow = (key: 'name' | 'light' | 'dark', label: string): React.JSX.Element => (
    <Row label={label} refused={refused === `theme.${key}`}>
      {(ids) => (
        <select {...ids} value={getTheme(theme[key]).name} onChange={(e) => choose('theme', key, e.target.value)}>
          {THEME_NAMES.map((name) => <option key={name} value={name}>{themeLabel(name)}</option>)}
        </select>
      )}
    </Row>
  )

  const pauses = [...new Set([...PAUSES, editor.autosaveDelayMs])].sort((a, b) => a - b)
  const folderWorks = journalPage({ files: [], dirs: [] }, journal.folder, 'x') !== null
  const apiKey = chat.provider === 'anthropic' ? 'ANTHROPIC_API_KEY' : 'OPENAI_API_KEY'

  return (
    <div className="settings-form">
      <section aria-labelledby={`${id}-look`}>
        <h2 id={`${id}-look`}>Look</h2>
        {check('theme', 'followSystem', 'Follow the system', theme.followSystem,
          'Changes between two themes when your computer changes between light and dark.')}
        {theme.followSystem ? <>{themeRow('light', 'Light theme')}{themeRow('dark', 'Dark theme')}</> : themeRow('name', 'Theme')}
        <Row label="Font size" hint={`In pixels, from ${FONT_SIZE.min} to ${FONT_SIZE.max}.`} refused={refused === 'editor.fontSize'}>
          {(ids) => (
            <Field
              {...ids}
              {...FONT_SIZE}
              type="number"
              value={String(editor.fontSize)}
              onInput={(typed) => {
                const size = Number(typed)
                if (size >= FONT_SIZE.min && size <= FONT_SIZE.max) choose('editor', 'fontSize', size)
              }}
              onDone={onSave}
            />
          )}
        </Row>
      </section>

      <section aria-labelledby={`${id}-writing`}>
        <h2 id={`${id}-writing`}>Writing</h2>
        <Row label="Open notes in" refused={refused === 'editor.defaultMode'}>
          {(ids) => (
            <select {...ids} value={editor.defaultMode} onChange={(e) => choose('editor', 'defaultMode', e.target.value)}>
              {MODE_OPTIONS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
            </select>
          )}
        </Row>
        <Row label="Save when you stop typing" refused={refused === 'editor.autosaveDelayMs'}>
          {(ids) => (
            <select
              {...ids}
              value={editor.autosaveDelayMs}
              onChange={(e) => choose('editor', 'autosaveDelayMs', Number(e.target.value))}
            >
              {pauses.map((ms) => <option key={ms} value={ms}>{pauseLabel(ms)}</option>)}
            </select>
          )}
        </Row>
        {check('editor', 'autosaveOnSwitch', 'Save when you leave a note', editor.autosaveOnSwitch,
          'Also when you close the window. When this is off, Nodebook asks first.')}
      </section>

      <section aria-labelledby={`${id}-today`}>
        <h2 id={`${id}-today`}>Today</h2>
        {field('journal', 'folder', 'Journal folder', journal.folder, folderWorks
          ? 'The folder in your vault for the notes that Today makes.'
          : 'Today can’t use this folder. Enter a folder inside your vault, with no name that starts with a dot.')}
      </section>

      <section aria-labelledby={`${id}-answers`}>
        <h2 id={`${id}-answers`}>Search and answers</h2>
        {check('talk', 'enabled', 'Search by meaning', talk.enabled,
          'Runs on this computer, and your notes stay on it. The first time, Nodebook downloads a model of about 285 MB.')}
        <Row label="Who answers questions" hint={chatDestination(chat)} refused={refused === 'talk.chat.provider'}>
          {(ids) => (
            <select {...ids} value={chat.provider} onChange={(e) => chooseProvider(e.target.value as Provider)}>
              <option value="none">Nobody</option>
              {PROVIDERS.map(({ label, options }) => (
                <optgroup key={label} label={label}>
                  {options.map(([value, name]) => <option key={value} value={value}>{name}</option>)}
                </optgroup>
              ))}
            </select>
          )}
        </Row>
        {(chat.provider === 'ollama' || chat.provider === 'openai-compat') &&
          field('talk.chat', 'baseUrl', 'Address', chat.baseUrl, chat.provider === 'ollama'
            ? 'Leave this empty for Ollama on this computer.'
            : 'Needed. For example, http://localhost:1234/v1.')}
        {chat.provider !== 'none' && chat.provider !== 'cli' &&
          field('talk.chat', 'model', 'Model', chat.model,
            chat.provider === 'ollama' || chat.provider === 'openai-compat'
              ? 'Needed. Use the name your server gives it, such as llama3.2.'
              : 'Leave this empty for the usual model.')}
        {chat.provider === 'cli' && field('talk.chat', 'command', 'Command', chat.command,
          'Needed. The program that reads the question and prints the answer. Its arguments are in the file.')}
        {(chat.provider === 'codex-cli' || chat.provider === 'claude-cli') &&
          field('talk.chat', 'command', 'Command', chat.command,
            `Leave this empty for ${chat.provider === 'codex-cli' ? 'codex' : 'claude'}. If Nodebook can’t find it, enter its full path.`)}
        {(chat.provider === 'anthropic' || chat.provider === 'openai-compat') && (
          <p className="setting-note">
            {chat.provider === 'anthropic' ? 'This needs an API key.' : 'If the server needs an API key,'}{' '}
            {chat.provider === 'anthropic' ? 'Put' : 'put'} it in the environment variable <code>{apiKey}</code>, then
            start Nodebook again.
          </p>
        )}
        {inFile && KEYED.has(chat.provider) && (
          <p className="setting-note">
            {!inFile.owner || inFile.owner === chatPlace(chat)
              ? 'The settings file has an API key. Nodebook can send it to this provider.'
              : <>The settings file has an API key for another place, so Nodebook does not send it here. To send it, choose{' '}
                <b>Edit the file</b> and set <code>apiKeyFor = {JSON.stringify(chatPlace(chat))}</code>.</>}
          </p>
        )}
      </section>

      <p className="settings-rest">All other settings are in the file. Choose <b>Edit the file</b> to change them.</p>
    </div>
  )
}
