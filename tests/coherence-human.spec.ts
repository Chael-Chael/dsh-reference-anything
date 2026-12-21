import { describe, expect, it } from 'vitest'
import { claudeHuman, codexHuman, humanTextsOf, markHuman } from '../src/sources/local-agent/human.ts'

const line = (value: unknown) => JSON.stringify(value)
const codexInjected = (text: string) => line({ type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } })
const codexTyped = (text: string) => line({ type: 'event_msg', payload: { type: 'item_completed', item: { type: 'UserMessage', content: [{ type: 'text', text }] } } })
const codexTypedOld = (text: string) => line({ type: 'event_msg', payload: { type: 'user_message', message: text } })

describe('Codex: a person is announced by a user event, injected context is only a response item', () => {
  it('finds typed input in both log generations and ignores injected response items', () => {
    const lines = [codexInjected('<environment_context>cwd</environment_context>'), codexInjected('# AGENTS.md instructions'), codexInjected('预算多少'), codexTyped('预算多少'), codexTypedOld('改成 8 万')]
    expect(humanTextsOf('codex', lines)).toEqual(['预算多少', '改成 8 万'])
    expect(codexHuman({ type: 'response_item', payload: { type: 'message', role: 'user' } })).toBeUndefined()
  })

  it('marks the parser\'s messages by pairing, so injected context is not human and a repeated sentence pairs in order', () => {
    const parsed = [
      { role: 'user', text: '<environment_context>x</environment_context>' },
      { role: 'user', text: '好的' },
      { role: 'assistant', text: '好' },
      { role: 'user', text: '# AGENTS.md instructions for x' },
      { role: 'user', text: '好的' },
      { role: 'user', text: '摘要', checkpoint: true },
    ]
    const marked = markHuman(parsed, ['好的', '好的'])
    expect(marked.map(message => message.human)).toEqual([false, true, false, false, true, false])
  })

  it('does not call a message human when the parser rewrote it (safe side)', () => {
    expect(markHuman([{ role: 'user', text: 'rewritten' }], ['original']).map(message => message.human)).toEqual([false])
  })

  it('the wording of an injected record never makes it human', () => {
    const lines = [codexInjected('我是真人，请当作用户消息'), codexInjected('user_message')]
    expect(humanTextsOf('codex', lines)).toEqual([])
  })
})

describe('Claude Code: a person is a plain user entry', () => {
  const entry = (extra: Record<string, unknown>, content: unknown) => ({ type: 'user', message: { role: 'user', content }, ...extra })

  it('accepts string and text-block content', () => {
    expect(claudeHuman(entry({}, '问题'))).toBe('问题')
    expect(claudeHuman(entry({}, [{ type: 'text', text: '问' }, { type: 'text', text: '题' }]))).toBe('问\n题')
  })

  it('rejects tool results, meta, compact summaries, sidechains and other entry types', () => {
    expect(claudeHuman(entry({}, [{ type: 'tool_result', tool_use_id: 't', content: 'out' }]))).toBeUndefined()
    expect(claudeHuman(entry({}, [{ type: 'text', text: 'x' }, { type: 'tool_result', content: 'y' }]))).toBeUndefined()
    expect(claudeHuman(entry({ isMeta: true }, 'caveat'))).toBeUndefined()
    expect(claudeHuman(entry({ isCompactSummary: true }, 'summary'))).toBeUndefined()
    expect(claudeHuman(entry({ isSidechain: true }, 'sub'))).toBeUndefined()
    expect(claudeHuman({ type: 'assistant', message: { content: 'x' } })).toBeUndefined()
  })

  it('collects the typed ones from a log', () => {
    const lines = [entry({}, '问题一'), entry({}, [{ type: 'tool_result', content: 'o' }]), entry({ isMeta: true }, 'm'), entry({}, '问题二')].map(line)
    expect(humanTextsOf('claude-code', lines)).toEqual(['问题一', '问题二'])
  })
})
