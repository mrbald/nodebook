import { describe, expect, it } from 'vitest'
import { DEFAULTS, DEFAULT_TOML, fileApiKey, keepKeyPlace, parseSettings, setSetting, setTalkEnabled, setThemeMode } from './settings'

const FORM: [table: string, key: string, value: string | number | boolean][] = [
  ['theme', 'followSystem', false],
  ['theme', 'light', 'solarized-light'],
  ['theme', 'dark', 'nord'],
  ['theme', 'name', 'dracula'],
  ['editor', 'fontSize', 18],
  ['editor', 'defaultMode', 'reading'],
  ['editor', 'autosaveDelayMs', 2000],
  ['editor', 'autosaveOnSwitch', false],
  ['journal', 'folder', 'Notes/Day "pages" \\ 日記'],
  ['talk', 'enabled', true],
  ['talk.chat', 'provider', 'openai-compat'],
  ['talk.chat', 'model', 'llama3.2'],
  ['talk.chat', 'baseUrl', 'http://localhost:1234/v1'],
  ['talk.chat', 'command', "C:\\Program Files\\it's.exe"]
]

const valueAt = (raw: string, table: string, key: string): unknown =>
  table.split('.').reduce((node, part) => node[part] as never, parseSettings(raw) as never as Record<string, unknown>)[key]

describe('setSetting', () => {
  it.each(FORM)('changes one line of the shipped file for [%s] %s', (table, key, value) => {
    const next = setSetting(DEFAULT_TOML, table, key, value)!
    expect(valueAt(next, table, key)).toBe(value)
    const before = DEFAULT_TOML.split('\n')
    const after = next.split('\n')
    expect(after).toHaveLength(before.length)
    const changed = after.filter((line, i) => line !== before[i])
    expect(changed).toHaveLength(1)
    expect(changed[0].startsWith(`${key} = `)).toBe(true)
  })

  it('keeps comments, order, spacing and unknown keys', () => {
    const raw = [
      '# mine', '[ talk . chat ] # who answers', "  model='old # one'   # not this", 'apiKey = "secret"', '',
      '[mine]', 'model = "leave me"', 'when = 2026-12-30T09:00:00Z', 'sizes = [', '  1,', '  2 ]', '',
      '[editor]', '\tfontSize\t=\t15\t# big'
    ].join('\n')
    expect(setSetting(raw, 'talk.chat', 'model', 'new')).toBe(raw.replace("'old # one'", '"new"'))
    expect(setSetting(raw, 'editor', 'fontSize', 20)).toBe(raw.replace('15', '20'))
  })

  it('keeps Windows line endings, and uses them for what it adds', () => {
    const raw = '[editor]\r\nfontSize = 15 # big\r\n\r\n[journal]\r\n'
    expect(setSetting(raw, 'editor', 'fontSize', 20)).toBe(raw.replace('15', '20'))
    expect(setSetting(raw, 'journal', 'folder', 'Day')).toBe(`${raw}folder = "Day"\r\n`)
    expect(setSetting(raw, 'theme', 'name', 'nord')).toBe(`${raw}\r\n[theme]\r\nname = "nord"\r\n`)
  })

  it('adds a missing key to its table, above what is there', () => {
    expect(setSetting('[editor] # mine\n# size\n\n[theme]\nname = "nord"', 'editor', 'fontSize', 20))
      .toBe('[editor] # mine\nfontSize = 20\n# size\n\n[theme]\nname = "nord"')
    expect(setSetting('[editor]', 'editor', 'fontSize', 20)).toBe('[editor]\nfontSize = 20')
  })

  it('adds a missing table at the end', () => {
    expect(setSetting('', 'editor', 'fontSize', 20)).toBe('[editor]\nfontSize = 20\n')
    expect(setSetting('[talk]\nenabled = true', 'talk.chat', 'provider', 'ollama'))
      .toBe('[talk]\nenabled = true\n\n[talk.chat]\nprovider = "ollama"\n')
    expect(setSetting('[talk.chat]\nmodel = ""\n\n', 'talk', 'enabled', true))
      .toBe('[talk.chat]\nmodel = ""\n\n[talk]\nenabled = true\n')
  })

  it('replaces a value of the wrong kind', () => {
    expect(setSetting('[editor]\nfontSize = "big"\n', 'editor', 'fontSize', 20)).toBe('[editor]\nfontSize = 20\n')
  })

  it('returns the same text when the value is already there', () => {
    expect(setSetting('editor = { fontSize = 20 }', 'editor', 'fontSize', 20)).toBe('editor = { fontSize = 20 }')
  })

  it.each([
    ['a dotted key', 'talk.enabled = false\n', 'talk', 'enabled', true],
    ['a dotted key in a table', '[talk]\nchat.model = "a"\n', 'talk.chat', 'model', 'b'],
    ['an inline table', 'talk = { enabled = false }\n', 'talk', 'enabled', true],
    ['a quoted key', '[talk]\n"enabled" = false\n', 'talk', 'enabled', true],
    ['a quoted table', '["talk"]\nenabled = false\n', 'talk', 'enabled', true],
    ['a text over several lines', '[talk.chat]\nmodel = """\na"""\n', 'talk.chat', 'model', 'b'],
    ['a list over several lines', '[talk.chat]\nmodel = [\n"a"]\n', 'talk.chat', 'model', 'b'],
    ['a table that is a value', 'talk = 1\n', 'talk', 'enabled', true],
    ['a list of tables', '[[talk]]\nenabled = false\n', 'talk', 'enabled', true],
    ['a file with an error', '[talk\nenabled = false\n', 'talk', 'enabled', true]
  ])('refuses %s', (_name, raw, table, key, value) => {
    expect(setSetting(raw, table, key, value)).toBeNull()
  })

  it('is not fooled by lines inside a longer text', () => {
    // The first match is inside a text, so the change is refused.
    expect(setSetting('[mine]\nnote = """\n[talk]\nenabled = false\n"""\n[talk]\nenabled = false\n', 'talk', 'enabled', true))
      .toBeNull()
    expect(setSetting('[mine]\nnote = "a\u2028[talk]"\n[talk]\nenabled = false\n', 'talk', 'enabled', true))
      .toBe('[mine]\nnote = "a\u2028[talk]"\n[talk]\nenabled = true\n')
  })
})

describe('keepKeyPlace', () => {
  const chat = (provider: string, baseUrl: string, more = 'apiKey = "k"\n'): string =>
    `[talk.chat]\n${more}provider = "${provider}"\nbaseUrl = "${baseUrl}"\n`
  const owner = (from: string, to: string): string | undefined => fileApiKey(keepKeyPlace(from, to)!)?.owner

  it.each([
    ['a provider to another', ['anthropic', ''], ['openai-compat', ''], 'anthropic'],
    ['an address to another', ['openai-compat', 'https://a/v1'], ['openai-compat', 'https://b/v1'], 'https://a/v1'],
    ['Nobody, who had an address', ['none', 'https://a/v1'], ['anthropic', ''], 'https://a/v1'],
    ['Nobody', ['none', ''], ['anthropic', ''], 'none'],
    ['a command', ['cli', ''], ['ollama', ''], 'cli'],
    ['an address that Nobody keeps', ['ollama', 'https://a/v1'], ['none', 'https://a/v1'], 'https://a/v1'],
    ['nothing: the same address with a slash', ['ollama', 'https://a/v1'], ['ollama', 'https://a/v1/'], ''],
    ['nothing: an address that Anthropic does not use', ['anthropic', 'https://a/v1'], ['anthropic', ''], '']
  ])('keeps the key of %s', (_name, from, to, expected) => {
    expect(owner(chat(from[0], from[1]), chat(to[0], to[1]))).toBe(expected)
  })

  it('leaves an owner that is there, and a file without a key', () => {
    const owned = 'apiKey = "k"\napiKeyFor = "https://a/v1"\n'
    expect(owner(chat('ollama', '', owned), chat('anthropic', '', owned))).toBe('https://a/v1')
    expect(keepKeyPlace(chat('ollama', '', ''), chat('anthropic', '', ''))).toBe(chat('anthropic', '', ''))
  })
})

describe('values of the wrong kind', () => {
  it('read as the default and never throw', () => {
    for (const value of ['{ size = 17 }', '[17]', 'true', '2024-01-01']) {
      const { editor, talk } = parseSettings(`[editor]\nfontSize = ${value}\nautosaveDelayMs = ${value}\n[talk]\nrelatedMinScore = ${value}\n`)
      expect(editor, value).toEqual(DEFAULTS.editor)
      expect(talk.relatedMinScore, value).toBe(DEFAULTS.talk.relatedMinScore)
    }
  })

  it('finds a key and its owner, without reading anything else into it', () => {
    expect(fileApiKey('[talk.chat]\napiKey = "k"\n')).toEqual({ key: 'k', owner: '' })
    expect(fileApiKey('[talk.chat]\napiKeyFor = "anthropic"\napiKey = "k"\n')).toEqual({ key: 'k', owner: 'anthropic' })
    for (const raw of ['', '[talk.chat]\napiKey = ""\n', 'talk = 3\n', '[talk', '[talk.chat]\napiKey = 5\n']) {
      expect(fileApiKey(raw), raw).toBeNull()
    }
  })
})

describe('the quick switches', () => {
  it('change only their own value and keep its comment', () => {
    const raw = '[telemetry]\nenabled = false\n\n[talk]\nenabled = false # later\n'
    expect(setTalkEnabled(raw, true)).toBe('[telemetry]\nenabled = false\n\n[talk]\nenabled = true # later\n')
  })

  it('say so when they cannot change the file', () => {
    const raw = 'talk = { enabled = false }\ntheme = { followSystem = true }\n'
    expect(() => setTalkEnabled(raw, true)).toThrow('Edit the file')
    expect(() => setThemeMode(raw, 'dark')).toThrow('Edit the file')
  })
})
