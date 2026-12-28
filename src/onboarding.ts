/** Whether this is a new installation, and how far its first-run guide got. */
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import { defaultSettingsRecord, guideStateSchema, settingsRecordSchema } from './wire.ts'

export const ONBOARDING_SETTINGS_ID = 'onboarding'
export const onboardingSchema = z.object({ guide: guideStateSchema })
export type OnboardingRecord = z.infer<typeof onboardingSchema>

/** Whether a web-chat settings object holds no choice of the user; paths and profiles are detected, not chosen. */
export function untouchedRecord(record: Readonly<Record<string, unknown>>): boolean {
  const parsed = settingsRecordSchema.safeParse(record)
  if (!parsed.success) return false
  const initial = defaultSettingsRecord()
  return isDeepStrictEqual({ ...parsed.data, opencliPath: initial.opencliPath, profile: initial.profile }, initial)
}

/**
 * @param stored - what the core knows about saved settings.
 * @param webChatUntouched - the Web-chat source's own answer; undefined while it is not loaded.
 * @returns undefined while too little is loaded to tell. An existing user must never be taken for a new one.
 */
export function isFreshInstall(
  stored: { untouched: boolean | undefined; legacy: Readonly<Record<string, unknown>> | undefined } | undefined,
  webChatUntouched: boolean | undefined,
): boolean | undefined {
  if (stored?.untouched === false || webChatUntouched === false) return false
  if (stored?.legacy !== undefined && !untouchedRecord(stored.legacy)) return false
  if (stored?.untouched === undefined || (webChatUntouched === undefined && stored.legacy === undefined)) return undefined
  return true
}
