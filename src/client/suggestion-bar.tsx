import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import type { REFERENCE_ANYTHING_NS } from './locale.ts'
import type { DraftSnapshot, DraftStore } from './draft-tracking.ts'
import type { RankedSuggestion, SuggestionCandidate, SuggestionLogo } from './suggest.ts'
import { AgentLogo, PickerSourceLogo, ProviderLogo } from './provider-icons.tsx'

type T = TranslateNS<typeof REFERENCE_ANYTHING_NS>

/**
 * Ranking is local and runs on every keystroke. Only a pill that is not on
 * screen yet waits for this much quiet, so pills do not flash in and out
 * mid-word; a pill that stops matching leaves at once.
 */
export const SHOW_DELAY_MS = 120
/** Hidden for now by the user's decision (2026-12-29); set to true to show the pills again. */
export const SUGGESTIONS_VISIBLE: boolean = false
/** Shows nothing and fetches nothing. */
export const HiddenSuggestionBar: typeof SuggestionBar = () => null
/** How long a leaving pill plays its exit before it is removed. */
const EXIT_MS = 180

export interface SuggestionBarProps {
  sessionId: string
  draft: DraftStore
  /** Whether a trigger menu is open; pills step aside while it is. */
  menu: { subscribe(listener: () => void): () => void; getSnapshot(): { open: boolean } }
  /** `onLater` gets a fuller ranking when a slow source finishes after the first answer. */
  suggest(draft: string, skip: ReadonlySet<string>, signal: AbortSignal, onLater?: (next: readonly RankedSuggestion[]) => void): Promise<readonly RankedSuggestion[]>
  /** Insert the chip at the end of the draft; true when the composer applied it. */
  insert(candidate: SuggestionCandidate, draft: DraftSnapshot): boolean
  /** Warm the candidate cache when the composer appears, so the first draft does not wait for a fetch. */
  prefetch?(): void
  t: T
}

/** Keys the user dismissed or already inserted, per session, for the life of the page. */
const skipped = new Map<string, Set<string>>()
function skipSet(sessionId: string): Set<string> {
  let set = skipped.get(sessionId)
  if (!set) skipped.set(sessionId, set = new Set())
  return set
}

/**
 * Dock entry above the composer: up to two pills naming outside conversations
 * whose titles match the draft. A pill inserts the same chip the `@` menu
 * would; nothing is read or sent until the user sends the message.
 */
export function SuggestionBar({ sessionId, draft: draftStore, menu, suggest, insert, prefetch, t }: SuggestionBarProps) {
  const draft = useSyncExternalStore(draftStore.subscribe, draftStore.getSnapshot)
  const menuOpen = useSyncExternalStore(menu.subscribe, () => menu.getSnapshot().open)
  const [items, setItems] = useState<readonly RankedSuggestion[]>([])
  const [active, setActive] = useState<string>()
  const latest = useRef(draft)
  latest.current = draft

  useEffect(() => { prefetch?.() }, [prefetch])

  useEffect(() => {
    // An emptied draft (sent or cleared) drops the last round, so the next draft never flashes stale pills.
    if (!draft.text.trim()) { setItems([]); return }
    const controller = new AbortController()
    const typedAt = performance.now()
    let timer: ReturnType<typeof setTimeout> | undefined
    const apply = (next: readonly RankedSuggestion[]) => {
      if (controller.signal.aborted) return
      // Pills still matching stay (in the new order); pills that stopped matching go now.
      setItems(current => {
        const kept = next.filter(item => current.some(shown => shown.key === item.key))
        return kept.length === current.length && kept.every((item, index) => item.key === current[index]!.key) ? current : kept
      })
      clearTimeout(timer)
      timer = setTimeout(() => { if (!controller.signal.aborted) setItems(next) }, Math.max(0, SHOW_DELAY_MS - (performance.now() - typedAt)))
    }
    suggest(draft.text, skipSet(sessionId), controller.signal, apply)
      .then(apply)
      .catch(() => { if (!controller.signal.aborted) setItems([]) })
    return () => { clearTimeout(timer); controller.abort() }
  }, [draft.text, sessionId, suggest])

  const visible = menuOpen || !draft.text.trim() ? EMPTY : items
  const rendered = usePresence(visible)
  if (!rendered.length) return null

  const drop = (key: string) => {
    skipSet(sessionId).add(key)
    setItems(current => current.filter(item => item.key !== key))
  }

  return (
    <div data-reference-anything-suggestions="" role="group" aria-label={t('suggest.aria')} style={barStyle}>
      <style>{PILL_CSS}</style>
      {rendered.map(({ item, leaving }) => {
        const shown = !leaving && active === item.key
        const age = relativeAge(item.updatedAt)
        return (
          <span
            key={item.key}
            style={{ ...pillStyle, ...(shown ? pillActiveStyle : {}) }}
            className={leaving ? 'ra-pill ra-pill-out' : 'ra-pill'}
            data-reference-anything-suggestion={item.key}
            aria-hidden={leaving || undefined}
            onMouseEnter={() => setActive(item.key)}
            onMouseLeave={() => setActive(current => current === item.key ? undefined : current)}
            onFocus={() => setActive(item.key)}
            onBlur={() => setActive(current => current === item.key ? undefined : current)}
          >
            <button
              type="button"
              style={pillButtonStyle}
              title={t('suggest.insertTitle', { label: item.insert.label })}
              onMouseDown={event => event.preventDefault()}
              onClick={() => { if (insert(item, latest.current)) drop(item.key) }}
            >
              <span style={logoStyle} title={item.sourceLabel}><SourceLogo logo={item.logo} /></span>
              <span style={titleStyle}>{item.title}</span>
              {age && <span style={ageStyle}>{age}</span>}
            </button>
            <button type="button" style={{ ...closeStyle, ...(shown ? {} : closeHiddenStyle) }} aria-label={t('suggest.dismiss', { label: item.title })} onMouseDown={event => event.preventDefault()} onClick={() => drop(item.key)}>
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
            </button>
          </span>
        )
      })}
    </div>
  )
}

const EMPTY: readonly RankedSuggestion[] = []

/** Keeps removed pills mounted for their exit; new ones enter where they rank. */
function usePresence(items: readonly RankedSuggestion[]): { item: RankedSuggestion; leaving: boolean }[] {
  const [leaving, setLeaving] = useState<readonly { item: RankedSuggestion; index: number }[]>([])
  const previous = useRef(items)
  useEffect(() => {
    const before = previous.current
    previous.current = items
    const keys = new Set(items.map(item => item.key))
    const gone = before.flatMap((item, index) => keys.has(item.key) ? [] : [{ item, index }])
    if (!gone.length) { setLeaving(current => current.filter(entry => !keys.has(entry.item.key))); return }
    setLeaving(current => [...current.filter(entry => !keys.has(entry.item.key) && !gone.some(g => g.item.key === entry.item.key)), ...gone])
  }, [items])
  // Apart from the effect above: a new pill arriving during an exit must not cancel the removal.
  useEffect(() => {
    if (!leaving.length) return
    const timer = setTimeout(() => setLeaving(current => current.filter(entry => !leaving.includes(entry))), EXIT_MS)
    return () => clearTimeout(timer)
  }, [leaving])
  const out = items.map(item => ({ item, leaving: false }))
  for (const { item, index } of leaving) if (!items.some(live => live.key === item.key)) out.splice(Math.min(index, out.length), 0, { item, leaving: true })
  return out
}

/** The same logo the `@` menu draws for this source. */
function SourceLogo({ logo }: { logo: SuggestionLogo | undefined }) {
  if (logo && 'provider' in logo) return <ProviderLogo provider={logo.provider} size={16} />
  if (logo && 'agent' in logo) return <AgentLogo agent={logo.agent} size={16} />
  return <PickerSourceLogo kind="session" size={16} />
}

const UNITS: readonly [Intl.RelativeTimeFormatUnit, number][] = [['year', 31_536_000_000], ['month', 2_592_000_000], ['week', 604_800_000], ['day', 86_400_000], ['hour', 3_600_000], ['minute', 60_000]]
/** "2 天前" / "2 days ago" in the page language; undefined without a time. */
export function relativeAge(updatedAt: number | undefined, now = Date.now(), locale = typeof document === 'undefined' ? undefined : document.documentElement.lang || undefined): string | undefined {
  if (updatedAt === undefined || !Number.isFinite(updatedAt)) return undefined
  const elapsed = Math.max(0, now - updatedAt)
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  for (const [unit, size] of UNITS) if (elapsed >= size) return format.format(-Math.floor(elapsed / size), unit)
  return format.format(0, 'minute')
}

// No plate of its own: each pill carries its own fill, so nothing shows as a
// white band around them on the composer seat.
const barStyle = {
  // flex: none — the dock is a column; letting it shrink cut the pills to a sliver.
  // The stack is wider than the composer card by the host's side clearance;
  // inset by it so the pills line up with the card's left edge.
  display: 'flex', alignItems: 'center', gap: 8, alignSelf: 'flex-start', flex: 'none', minWidth: 0,
  marginInline: 'var(--dsh-composer-side-clearance, 16px)', maxWidth: 'calc(100% - 2 * var(--dsh-composer-side-clearance, 16px))',
  fontSize: 13, lineHeight: '20px',
} as const
const pillStyle = {
  display: 'inline-flex', alignItems: 'center', minWidth: 0, maxWidth: '45%', flex: '0 1 auto', height: 28, boxSizing: 'border-box',
  borderRadius: 12, background: 'var(--dsw-alias-bg-module-platform)', boxShadow: 'inset 0 0 0 0.5px transparent',
  transition: 'box-shadow .12s cubic-bezier(.4,0,.2,1)',
} as const
// Motion from transitions.dev: Toast open/close for the rise + blur + fade,
// Notification badge for the springy scale (separate `translate`/`scale` so
// each keeps its own curve), and its close curve for leaving.
const EASE_OUT = 'cubic-bezier(.22,1,.36,1)'
const SPRING = 'cubic-bezier(.34,1.36,.64,1)'
const EASE_CLOSE = 'cubic-bezier(.4,0,.2,1)'
const PILL_CSS = `
@keyframes ra-pill-rise { from { translate: 0 8px; opacity: 0; filter: blur(2px) } to { translate: 0 0; opacity: 1; filter: blur(0) } }
@keyframes ra-pill-pop { from { scale: .94 } to { scale: 1 } }
[data-reference-anything-suggestions] .ra-pill { transform-origin: left center;
  animation: ra-pill-rise .2s ${EASE_OUT} both, ra-pill-pop .3s ${SPRING} both }
[data-reference-anything-suggestions] .ra-pill:nth-child(3) { animation-delay: .05s }
[data-reference-anything-suggestions] .ra-pill-out { animation: none; opacity: 0; translate: 0 4px; scale: .97; filter: blur(2px); pointer-events: none;
  transition: opacity ${EXIT_MS}ms ${EASE_CLOSE}, translate ${EXIT_MS}ms ${EASE_CLOSE}, scale ${EXIT_MS}ms ${EASE_CLOSE}, filter ${EXIT_MS}ms ${EASE_CLOSE} }
[data-reference-anything-suggestions] .ra-pill > button { transition: opacity .15s ease-in-out, scale .15s ${EASE_CLOSE} }
[data-reference-anything-suggestions] .ra-pill:active > button:first-child { scale: .97 }
[data-reference-anything-suggestions] .ra-pill > button:focus-visible { outline: var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary,#4176e6)); outline-offset: -2px }
@media (prefers-reduced-motion: reduce) { [data-reference-anything-suggestions] .ra-pill, [data-reference-anything-suggestions] .ra-pill > button { animation: none; transition: none; filter: none } }
`
const pillActiveStyle = { boxShadow: 'inset 0 0 0 0.5px var(--dsw-alias-border-l2)' } as const
const pillButtonStyle = {
  display: 'inline-flex', alignItems: 'center', gap: 6, minWidth: 0, height: '100%', padding: '0 2px 0 8px', border: 0, borderRadius: 12, background: 'transparent',
  color: 'var(--dsw-alias-label-primary)', font: 'inherit', fontSize: 13, lineHeight: '20px', cursor: 'pointer',
} as const
const logoStyle = { flex: 'none', display: 'inline-flex', width: 16, height: 16, color: 'var(--dsw-alias-label-secondary)' } as const
const titleStyle = { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } as const
const ageStyle = { flex: 'none', fontSize: 12, color: 'var(--dsw-alias-label-tertiary)' } as const
const closeStyle = {
  flex: 'none', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 20, height: 20, margin: '0 4px 0 2px', padding: 0,
  border: 0, borderRadius: 8, background: 'transparent', color: 'var(--dsw-alias-label-tertiary)', cursor: 'pointer',
} as const
// Invisible but keeps its slot, so hover never widens the pill (design.md:
// hover changes no size). Still in the tab order; focus shows it.
const closeHiddenStyle = { opacity: 0 } as const
