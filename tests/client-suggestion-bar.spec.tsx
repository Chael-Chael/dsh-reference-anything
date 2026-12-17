// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { SHOW_DELAY_MS, SuggestionBar } from '../src/client/suggestion-bar.tsx'
import type { DraftSnapshot, DraftStore } from '../src/client/draft-tracking.ts'
import type { RankedSuggestion } from '../src/client/suggest.ts'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function draftStore(): DraftStore & { type(text: string): void } {
  let snapshot: DraftSnapshot = { text: '', caret: 0, draftRev: 0 }
  const listeners = new Set<() => void>()
  return {
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    getSnapshot: () => snapshot,
    type(text) { snapshot = { text, caret: text.length, draftRev: snapshot.draftRev + 1 }; for (const listener of listeners) listener() },
  } as DraftStore & { type(text: string): void }
}
const menu = { subscribe: () => () => undefined, getSnapshot: () => ({ open: false }) }
const pill = (key: string): RankedSuggestion => ({ key, title: key, sourceLabel: 'ChatGPT', score: 1, insert: { source: 's', ref: key, label: key, appearance: 'session', clipboardText: '' } as never })
const shown = (host: HTMLElement) => Array.from(host.querySelectorAll('[data-reference-anything-suggestion]:not(.ra-pill-out)')).map(node => node.getAttribute('data-reference-anything-suggestion'))

let root: Root | undefined
let host: HTMLElement | undefined
beforeEach(() => { vi.useFakeTimers() })
afterEach(() => {
  act(() => root?.unmount())
  host?.remove()
  root = undefined
  vi.useRealTimers()
})

function mount(answers: Record<string, readonly RankedSuggestion[]>, prefetch = vi.fn()) {
  const draft = draftStore()
  const suggest = vi.fn(async (text: string) => answers[text] ?? [])
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => { root!.render(<SuggestionBar sessionId={`s${Math.random()}`} draft={draft} menu={menu} suggest={suggest} insert={() => true} prefetch={prefetch} t={((key: string) => key) as never} />) })
  return { draft, suggest, prefetch, host }
}

describe('suggestion bar timing', () => {
  it('prefetches candidates when it mounts', () => {
    const { prefetch } = mount({})
    expect(prefetch).toHaveBeenCalledTimes(1)
  })

  it('ranks on every keystroke but shows a new pill only after a short pause', async () => {
    const { draft, suggest, host } = mount({ 'codex 换账号': [pill('a')] })
    await act(async () => { draft.type('codex 换账号') })
    expect(suggest).toHaveBeenCalledTimes(1)
    expect(shown(host)).toEqual([])
    await act(async () => { await vi.advanceTimersByTimeAsync(SHOW_DELAY_MS) })
    expect(shown(host)).toEqual(['a'])
  })

  it('keeps a pill that still matches while typing, and drops one that stopped matching at once', async () => {
    const { draft, host } = mount({ 'codex 换账号': [pill('a'), pill('b')], 'codex 换账号方': [pill('a'), pill('c')] })
    await act(async () => { draft.type('codex 换账号') })
    await act(async () => { await vi.advanceTimersByTimeAsync(SHOW_DELAY_MS) })
    expect(shown(host)).toEqual(['a', 'b'])
    await act(async () => { draft.type('codex 换账号方') })
    expect(shown(host)).toEqual(['a'])
    await act(async () => { await vi.advanceTimersByTimeAsync(SHOW_DELAY_MS) })
    expect(shown(host)).toEqual(['a', 'c'])
  })

  it('does not show a pill for a draft the user typed past within the pause', async () => {
    const { draft, host } = mount({ 'codex 换账号': [pill('a')] })
    await act(async () => { draft.type('codex 换账号') })
    await act(async () => { await vi.advanceTimersByTimeAsync(SHOW_DELAY_MS / 2) })
    await act(async () => { draft.type('codex 换账号 再写点别的') })
    await act(async () => { await vi.advanceTimersByTimeAsync(SHOW_DELAY_MS * 2) })
    expect(shown(host)).toEqual([])
    // The same draft, left alone, does show it: the empty result above is the pause at work.
    await act(async () => { draft.type('codex 换账号') })
    await act(async () => { await vi.advanceTimersByTimeAsync(SHOW_DELAY_MS) })
    expect(shown(host)).toEqual(['a'])
  })
})
