/** `@` menu layout settings owned by the core menu. Shared by Host and client. */
import { defaultPickerSettings, pickerSettingsSchema, pickerSourceSchema, type PickerSettings } from './wire.ts'

export const MENU_SETTINGS_ID = 'menu'

export const menuSettingsSchema = pickerSettingsSchema
export type MenuSettings = PickerSettings
export const defaultMenuSettings = defaultPickerSettings

/** Menu defaults up to 0.5.2: commands and skills came first. */
export function formerMenuSettings(): MenuSettings {
  const picker = defaultPickerSettings()
  const orders = { commands: 0, skills: 5, files: 10, sessions: 20, agents: 25, conversations: 30, drives: 35, plugins: 40 }
  for (const source of pickerSourceSchema.options) picker[source].order = orders[source]
  return picker
}

/** Positions are relative to each other, so a user's order is kept or replaced as a whole. */
export const MENU_ORDER_PATHS: readonly (readonly string[])[] = pickerSourceSchema.options.map(source => [source, 'order'])

export function menuSettingsFromLegacy(legacy: Readonly<Record<string, unknown>>): MenuSettings | undefined {
  if (legacy.picker === undefined) return undefined
  const parsed = pickerSettingsSchema.safeParse(legacy.picker)
  return parsed.success ? parsed.data : undefined
}
