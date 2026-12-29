import { describe, expect, it } from 'vitest'
import { inWorkspace, joinLocalPath } from '../src/sources/local-agent/path.ts'
import { AGENT_KINDS, defaultAgentRoots, expandRoot, isAgentKind, isQueryKind } from '../src/sources/local-agent/registry.ts'

describe('local-agent path dialects', () => {
  it('preserves an explicitly POSIX home on every host platform', () => {
    expect(joinLocalPath('/home/u', '.codex', 'sessions')).toBe('/home/u/.codex/sessions')
    expect(expandRoot('~/.codex/sessions', '/home/u')).toBe('/home/u/.codex/sessions')
    for (const kind of AGENT_KINDS) {
      for (const root of defaultAgentRoots(kind, '/home/u')) expect(root.startsWith('/home/u/')).toBe(true)
    }
  })

  it('preserves an explicitly Windows home on every host platform', () => {
    expect(joinLocalPath('C:\\Users\\u', '.codex', 'sessions')).toBe('C:\\Users\\u\\.codex\\sessions')
    expect(expandRoot('~/.codex/sessions', 'C:\\Users\\u')).toBe('C:\\Users\\u\\.codex\\sessions')
    for (const kind of AGENT_KINDS) {
      for (const root of defaultAgentRoots(kind, 'C:\\Users\\u')) expect(root.startsWith('C:\\Users\\u\\')).toBe(true)
    }
  })

  it('accepts the workspace itself and descendants in either explicit dialect', () => {
    expect(inWorkspace('/w/app', '/w/app')).toBe(true)
    expect(inWorkspace('/w/app/src/../test', '/w/app')).toBe(true)
    expect(inWorkspace('C:\\work\\app', 'C:\\work\\app')).toBe(true)
    expect(inWorkspace('C:\\work\\app\\src', 'C:\\work\\app\\.')).toBe(true)
  })

  it('rejects siblings, traversal, different dialects, and different Windows volumes', () => {
    expect(inWorkspace('/w/application', '/w/app')).toBe(false)
    expect(inWorkspace('/w/app/../secret', '/w/app')).toBe(false)
    expect(inWorkspace('C:\\work\\application', 'C:\\work\\app')).toBe(false)
    expect(inWorkspace('C:\\work\\app', '/work/app')).toBe(false)
    expect(inWorkspace('D:\\work\\app', 'C:\\work\\app')).toBe(false)
  })
})

describe('Agent registry', () => {
  it('lists every configurable Agent once, since the config schema is derived from this order', () => {
    expect(AGENT_KINDS).toEqual([
      'claude-code', 'codex', 'cursor', 'qoder', 'reasonix',
      'openclaw', 'kimi', 'grokbuild', 'hermes', 'gemini-cli', 'pi',
      'opencode', 'mimocode', 'zcode',
    ])
  })

  it('accepts only the names it lists', () => {
    for (const kind of AGENT_KINDS) expect(isAgentKind(kind)).toBe(true)
    for (const kind of ['nope', '', 'toString', '__proto__']) expect(isAgentKind(kind)).toBe(false)
  })

  it('knows where every Agent keeps its history', () => {
    expect(Object.fromEntries(AGENT_KINDS.map(kind => [kind, defaultAgentRoots(kind, '/home/u')]))).toEqual({
      'claude-code': ['/home/u/.claude/projects'], codex: ['/home/u/.codex/sessions'], cursor: ['/home/u/.cursor/projects'],
      qoder: ['/home/u/.qoder/projects'], reasonix: ['/home/u/.reasonix/sessions'], openclaw: ['/home/u/.openclaw/agents'],
      kimi: ['/home/u/.kimi/sessions', '/home/u/.kimi-code/sessions'],
      grokbuild: ['/home/u/.grok/sessions', '/home/u/.grok/archived_sessions'], hermes: ['/home/u/.hermes/sessions'],
      'gemini-cli': ['/home/u/.gemini/history'], pi: ['/home/u/.pi/agent/sessions'],
      opencode: ['/home/u/.local/share/opencode'], mimocode: ['/home/u/.local/share/mimocode'], zcode: ['/home/u/.zcode/cli/db'],
    })
    expect(defaultAgentRoots('trae', '/home/u')).toEqual([])
  })

  it('marks the Agents whose file holds many conversations', () => {
    expect(AGENT_KINDS.filter(isQueryKind)).toEqual(['opencode', 'mimocode', 'zcode'])
    expect(isQueryKind('nope')).toBe(false)
  })

  it('expands a portable root and refuses one that has no fixed meaning', () => {
    expect(expandRoot('~', '/home/u')).toBe('/home/u')
    expect(expandRoot('/srv/logs', '/home/u')).toBe('/srv/logs')
    expect(expandRoot('relative/path', '/home/u')).toBeUndefined()
    expect(expandRoot('   ', '/home/u')).toBeUndefined()
  })
})
