// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createGuideState, guideDue, newInstallation, type GuideRemote } from '../src/client/guide-state.ts'
import type { GuideState, OnboardingStatus } from '../src/wire.ts'

/** One Host shared by several tabs. */
function fakeHost(initial: OnboardingStatus) {
  let status = initial
  const host = {
    failing: 0,
    set: (value: OnboardingStatus) => { status = value },
    get: () => status,
    remote: {
      onboardingGet: async () => ({ ok: true, value: status }),
      onboardingSet: async ({ guide }: { guide: GuideState }) => {
        if (host.failing-- > 0) return { ok: false, error: { code: 'x', message: 'busy' } }
        status = { ...status, guide }
        return { ok: true, value: status }
      },
    } as GuideRemote,
  }
  return host
}
const tabs: Array<ReturnType<typeof createGuideState>> = []
const tab = (remote: GuideRemote | undefined) => { const created = createGuideState(() => remote); tabs.push(created); return created }
/** What a browser does in every other tab after `localStorage.setItem`. */
const signalOtherTabs = () => { window.dispatchEvent(new StorageEvent('storage', { key: 'dsh-reference-anything.guide-changed' })) }

beforeEach(() => { vi.stubGlobal('localStorage', { getItem: () => null, setItem: vi.fn() }) })
afterEach(() => { for (const created of tabs.splice(0)) created.dispose(); vi.useRealTimers(); vi.unstubAllGlobals() })

it('is due only on a fresh installation, or when it was started and not ended', () => {
  const due = (fresh: boolean | undefined, guide: GuideState) => guideDue({ ...(fresh === undefined ? {} : { fresh }), guide })
  expect(guideDue(undefined)).toBe(false)
  expect([due(true, 'none'), due(false, 'started'), due(undefined, 'started')]).toEqual([true, true, true])
  expect([due(false, 'none'), due(undefined, 'none'), due(true, 'finished'), due(true, 'skipped')]).toEqual([false, false, false, false])
  expect([newInstallation(undefined), newInstallation({ guide: 'none' }), newInstallation({ guide: 'none', fresh: false }), newInstallation({ guide: 'skipped', fresh: false })])
    .toEqual(['unknown', 'unknown', false, true])
})

it('waits while the Host is still loading its data', async () => {
  vi.useFakeTimers()
  const host = fakeHost({ guide: 'none' })
  const guide = tab(host.remote)
  void guide.load()
  await vi.advanceTimersByTimeAsync(5_000)
  expect(guideDue(guide.getSnapshot())).toBe(false)
  host.set({ fresh: true, guide: 'none' })
  await vi.advanceTimersByTimeAsync(2_000)
  expect(guideDue(guide.getSnapshot())).toBe(true)
})

it('treats a Host without guide state as an installation already in use', async () => {
  const guide = tab({})
  await guide.load()
  expect(guide.getSnapshot()).toEqual({ fresh: false, guide: 'none' })
})

it('comes back after a reload until it ends, and never afterwards', async () => {
  const host = fakeHost({ fresh: true, guide: 'none' })
  const first = tab(host.remote)
  await first.load()
  expect(await first.begin()).toBe(true)
  await vi.waitFor(() => { expect(host.get().guide).toBe('started') })
  // Something was saved meanwhile, so the installation is no longer fresh.
  host.set({ fresh: false, guide: 'started' })
  const reloaded = tab(host.remote)
  await reloaded.load()
  expect(await reloaded.begin()).toBe(true)
  await reloaded.end('skipped')
  const again = tab(host.remote)
  await again.load()
  expect(guideDue(again.getSnapshot())).toBe(false)
  expect(await again.begin()).toBe(false)
})

it('ends in every tab at once, and a tab that starts late cannot revive it', async () => {
  const host = fakeHost({ fresh: true, guide: 'none' })
  const [here, there, late] = [tab(host.remote), tab(host.remote), tab(host.remote)]
  await Promise.all([here.load(), there.load(), late.load()])
  await here.begin(); await there.begin()
  await here.end('finished')
  signalOtherTabs()
  await vi.waitFor(() => { expect(guideDue(there.getSnapshot())).toBe(false) })
  expect(await late.begin()).toBe(false)
  expect(host.get().guide).toBe('finished')
})

it('stays ended here when saving fails at first, and saves again', async () => {
  vi.useFakeTimers()
  const host = fakeHost({ fresh: true, guide: 'started' })
  const guide = tab(host.remote)
  await guide.load()
  host.failing = 2
  const saved = guide.end('skipped')
  signalOtherTabs()
  await vi.advanceTimersByTimeAsync(1)
  expect(guideDue(guide.getSnapshot())).toBe(false)
  await vi.advanceTimersByTimeAsync(5_000)
  await saved
  expect(host.get().guide).toBe('skipped')
})

it('leaves an existing user\'s state alone when they open and close the guide themselves', async () => {
  const host = fakeHost({ fresh: false, guide: 'none' })
  const guide = tab(host.remote)
  await guide.load()
  await guide.end('skipped')
  expect(host.get().guide).toBe('none')
})
