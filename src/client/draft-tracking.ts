import type { InputTriggerController } from '@deepseek-ai/dsh-client-ui-input-trigger/client'

/** The composer draft as the input-trigger controller last saw it. */
export interface DraftSnapshot { readonly text: string; readonly caret: number; readonly draftRev: number }

export interface DraftStore {
  subscribe(listener: () => void): () => void
  getSnapshot(): DraftSnapshot
}

const EMPTY: DraftSnapshot = { text: '', caret: 0, draftRev: 0 }
type Track = InputTriggerController['track']
const stores = new WeakMap<object, DraftStore>()
const restores = new Set<() => void>()

/**
 * The draft store for one session's controller. The Host feeds every draft and
 * caret change through `track`; wrapping it is the only way a plugin can see
 * the draft.
 * shortcut: DSH 0.2.x exposes no draft projection to plugins; replace this
 * when the composer offers one.
 */
export function draftStoreOf(controller: InputTriggerController): DraftStore {
  const known = stores.get(controller)
  if (known) return known
  let snapshot = EMPTY
  const listeners = new Set<() => void>()
  const original: Track = controller.track
  const wrapped: Track = function (this: InputTriggerController, draft, caret, guard, draftRev) {
    if (draft !== snapshot.text || caret !== snapshot.caret || draftRev !== snapshot.draftRev) {
      snapshot = { text: draft, caret, draftRev }
      for (const listener of listeners) listener()
    }
    return original.call(this, draft, caret, guard, draftRev)
  }
  controller.track = wrapped
  restores.add(() => { if (controller.track === wrapped) controller.track = original })
  const store: DraftStore = {
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
    getSnapshot: () => snapshot,
  }
  stores.set(controller, store)
  return store
}

/** Undo every wrap; called when the plugin unloads. */
export function restoreDraftTracking(): void {
  for (const restore of restores) restore()
  restores.clear()
}
