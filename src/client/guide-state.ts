import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { GuideState, OnboardingStatus } from '../wire.ts'

/** The part of the Host Remote the guide needs; an older Host has neither method. */
export interface GuideRemote {
  onboardingGet?(): Promise<RemoteResult<OnboardingStatus>>
  onboardingSet?(input: { guide: GuideState }): Promise<RemoteResult<OnboardingStatus>>
}

/** Undefined until the Host has answered. */
export type GuideStatus = OnboardingStatus | undefined

export interface GuideStateStore {
  getSnapshot(): GuideStatus
  subscribe(listener: () => void): () => void
  /** Ask the Host, again and again while it is still loading its stored data. */
  load(): Promise<void>
  /** Take ownership of the automatic guide. False when it ended meanwhile, for example in another tab. */
  begin(): Promise<boolean>
  /** Remember the end for good; does nothing when no automatic guide is due. */
  end(guide: 'finished' | 'skipped'): Promise<void>
  dispose(): void
}

/** Tells other tabs to ask the Host again. Never read as the state itself. */
const SIGNAL_KEY = 'dsh-reference-anything.guide-changed'
const RETRY_MS = 2_000
/** Two minutes: far longer than a Host needs to load its data. */
const LOAD_ATTEMPTS = 60
const SAVE_ATTEMPTS = 5

/** Whether the guide should appear by itself. */
export function guideDue(status: GuideStatus): boolean {
  return status !== undefined && ((status.fresh === true && status.guide === 'none') || status.guide === 'started')
}

/**
 * Whether this installation started out empty, so that its first version is no
 * news. A later upgrade still announces itself: the first version is remembered
 * as already seen.
 */
export type NewInstallation = boolean | 'unknown'
export function newInstallation(status: GuideStatus): NewInstallation {
  if (status === undefined) return 'unknown'
  return status.guide !== 'none' || (status.fresh ?? 'unknown')
}

/**
 * The guide's place in its life: not shown, started, finished or skipped. The
 * Host stores it, so every tab, browser and reload sees the same answer.
 * @param remote - the mounted Remote face, if any.
 */
export function createGuideState(remote: () => GuideRemote | undefined): GuideStateStore {
  const store = createSnapshotStore<{ status: GuideStatus }>({ status: undefined })
  let ended: 'finished' | 'skipped' | undefined
  let disposed = false
  const timers = new Set<() => void>()
  const pause = () => new Promise<void>(resolve => {
    const done = () => { clearTimeout(timer); timers.delete(done); resolve() }
    const timer = setTimeout(done, RETRY_MS)
    timers.add(done)
  })
  const accept = (status: OnboardingStatus) => {
    if (disposed) return
    // Once ended here, an answer that was already on its way cannot bring the guide back.
    store.set({ status: ended ? { ...status, guide: ended } : status })
  }
  const ask = async (): Promise<OnboardingStatus | undefined> => {
    try {
      const face = remote()
      // An older Host keeps no guide state: treat it as an installation that is already in use.
      if (face && !face.onboardingGet) return { fresh: false, guide: 'none' }
      const result = await face?.onboardingGet?.()
      return result?.ok ? result.value : undefined
    } catch { return undefined }
  }
  const load = async () => {
    for (let attempt = 0; attempt < LOAD_ATTEMPTS && !disposed; attempt++) {
      const status = await ask()
      if (status) accept(status)
      if (status && (status.fresh !== undefined || status.guide !== 'none')) return
      await pause()
    }
  }
  const save = async (guide: GuideState): Promise<void> => {
    for (let attempt = 0; attempt < SAVE_ATTEMPTS && !disposed; attempt++) {
      try { if ((await remote()?.onboardingSet?.({ guide }))?.ok) break } catch { /* Try again below. */ }
      await pause()
    }
    try { window.localStorage.setItem(SIGNAL_KEY, `${guide}:${String(Date.now())}`) } catch { /* Other tabs ask again when they become visible. */ }
  }
  const reload = async () => { const status = await ask(); if (status) accept(status) }
  const onStorage = (event: StorageEvent) => { if (event.key === SIGNAL_KEY) void reload() }
  const onVisible = () => { if (document.visibilityState === 'visible' && guideDue(store.getSnapshot().status)) void reload() }
  window.addEventListener('storage', onStorage)
  document.addEventListener('visibilitychange', onVisible)
  return {
    getSnapshot: () => store.getSnapshot().status,
    subscribe: listener => store.subscribe(listener),
    load,
    async begin() {
      await reload()
      const status = store.getSnapshot().status
      if (!guideDue(status)) return false
      if (status!.guide === 'none') { accept({ ...status!, guide: 'started' }); void save('started') }
      return true
    },
    async end(guide) {
      if (!guideDue(store.getSnapshot().status)) return
      ended = guide
      accept({ ...store.getSnapshot().status!, guide })
      await save(guide)
    },
    dispose() {
      disposed = true
      for (const done of [...timers]) done()
      window.removeEventListener('storage', onStorage)
      document.removeEventListener('visibilitychange', onVisible)
    },
  }
}
