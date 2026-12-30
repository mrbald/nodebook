import { describe, expect, it } from 'vitest'
import { researchCodexReply } from './codex'
import { UnusableBranchReply } from './run'

const result = { branches: ['A', 'B'], urls: ['https://official.example/a#here', 'https://invented.example/b'] }
const lines = (...events: unknown[]): string => events.map((event) => JSON.stringify(event)).join('\n')
const item = (type: string, extra = {}) => ({ type: 'item.completed', item: { type, ...extra } })
const answer = (value: unknown) => item('agent_message', { text: JSON.stringify(value) })
const completed = { type: 'turn.completed' }

describe('research Codex transcript', () => {
  it('accepts only candidate URLs observed in completed native search or open results', () => {
    const search = item('web_search', {
      action: { type: 'search', query: 'topic' },
      results: [{ type: 'text_result', url: 'https://official.example:443/a' }]
    })
    expect(researchCodexReply(lines(search, answer(result), completed), 'live')).toEqual({
      branches: ['A', 'B'], urls: ['https://official.example/a'], discarded: 1
    })
    const open = item('web_search', { action: { type: 'other' }, results: [{ url: 'https://invented.example/b' }] })
    expect(researchCodexReply(lines(search, open, answer(result), completed), 'live')).toEqual({
      branches: ['A', 'B'], urls: ['https://official.example/a', 'https://invented.example/b'], discarded: 0
    })
    expect(() => researchCodexReply(lines(open, answer(result), completed), 'live')).toThrow(/native live web search/)
  })

  it('rejects a search-free discovery and incomplete turns', () => {
    expect(() => researchCodexReply(lines(answer(result), completed), 'live')).toThrow(/native live web search/)
    expect(() => researchCodexReply(lines(answer({ findings: [] })), 'disabled')).toThrow(/complete/)
  })

  it('rejects unexpected tools in either mode, including search during synthesis', () => {
    const final = answer({ findings: [] })
    expect(() => researchCodexReply(lines(item('command_execution'), final, completed), 'live')).toThrow(/unexpected/)
    expect(() => researchCodexReply(lines(item('web_search'), final, completed), 'disabled')).toThrow(/unexpected/)
    expect(researchCodexReply(lines(item('reasoning'), final, completed), 'disabled')).toEqual({ findings: [] })
  })
})

describe('broad research Codex transcript', () => {
  it('requires a branch plan with shared comparison questions and no tools', () => {
    const plan = { branches: ['A', 'B'], dimensions: ['Which criteria matter?'] }
    expect(researchCodexReply(lines(answer(plan), completed), 'disabled', 'plan')).toEqual(plan)
    expect(() => researchCodexReply(lines(answer(result), completed), 'disabled', 'plan')).toThrow(/invalid research plan/)
    expect(() => researchCodexReply(lines(item('web_search'), answer(plan), completed), 'disabled', 'plan')).toThrow(/unexpected/)
  })

  it('preserves a searched branch with no observed usable leads, without allowing invented URLs', () => {
    const search = item('web_search', {
      action: { type: 'search', query: 'branch' },
      results: [{ url: 'https://official.example/a' }]
    })
    const reply = answer({ urls: ['https://invented.example/b'] })
    expect(researchCodexReply(lines(search, reply, completed), 'live', 'branch')).toEqual({ urls: [], discarded: 1 })
    expect(() => researchCodexReply(lines(reply, completed), 'live', 'branch')).toThrow(UnusableBranchReply)
    expect(() => researchCodexReply(lines(search, item('command_execution'), reply, completed), 'live', 'branch')).toThrow(/unexpected/)
  })

  it('marks unusable completed branch replies as local and leaves runtime and safety errors systemic', () => {
    const malformed = answer({ findings: null })
    expect(() => researchCodexReply(lines(malformed, completed), 'disabled', 'branch')).toThrow(UnusableBranchReply)
    expect(() => researchCodexReply(lines(completed), 'disabled', 'branch')).toThrow(UnusableBranchReply)
    for (const [transcript, message] of [
      [lines(malformed), /did not complete/],
      [lines(malformed, completed, { type: 'turn.failed' }), /did not complete/],
      [lines(item('command_execution'), malformed, completed), /unexpected research item/]
    ] as const) {
      const parse = () => researchCodexReply(transcript, 'disabled', 'branch')
      expect(parse).toThrow(message)
      expect(parse).not.toThrow(UnusableBranchReply)
    }
  })
})
