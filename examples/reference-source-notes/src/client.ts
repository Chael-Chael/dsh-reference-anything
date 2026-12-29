/**
 * Browser half: a "Notes" group in the `@` menu.
 *
 * The core answers it from the Host source's `catalog` (filtered locally on
 * every keystroke) or `list`, applies the user's order, limit and shortcut
 * settings, and hides it while the Host source is not loaded.
 */
import type { Context } from '@deepseek-ai/cordis'
import { defineReferenceGroup } from 'dsh-reference-anything/sdk'

export const inject = ['referenceSources']

/** The group alone, so it can be built and tested without a page. */
export const notesGroup = defineReferenceGroup({
  id: 'notes', label: 'Notes', source: 'notes', order: 45, aliases: ['note'],
  icon: 'file', appearance: 'file',
})

export function apply(ctx: Context): void {
  ctx.effect(() => ctx.referenceSources.register(notesGroup), 'reference-notes.group')
}
