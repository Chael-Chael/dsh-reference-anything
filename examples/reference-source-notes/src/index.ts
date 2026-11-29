/**
 * Host half: a reference source over the notes in one directory.
 *
 * The source writes only `load` (one note as records), `list` (title search)
 * and `catalog` (every note's metadata, for the `@` menu);
 * `defineReferenceSource` gives the `reference` tool its list, search, read,
 * paging, continuation and revision checks, and the core serves the `@` menu
 * from `catalog` and `list`, so there is no Remote to write. Everything goes
 * through `ctx.references`, so the source unloads with this plugin: switching
 * its row off removes it from the `reference` tool, the `@` menu and the
 * settings panel at once.
 */
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { z as zod } from 'zod'
import { readFile, readdir, stat } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'
import { defineReferenceSource, referenceError } from 'dsh-reference-anything/source'

export const name = 'reference-notes'
export const inject = ['references']

/** The `source` half of every reference this plugin owns; permanent once used. */
export const SOURCE_ID = 'notes'

/** Deployment config: where the notes live. */
export interface Config { directory?: string }
export const Config: z<Config> = z.object({ directory: z.string().default('notes') })

/** User settings, stored by Reference Anything under this source id. */
const settingsSchema = zod.object({ extensions: zod.array(zod.string().startsWith('.')).default(['.md', '.txt']) })

interface Note { id: string; title: string; updatedAt: number }

export function apply(ctx: Context, config: Config = {}): void {
  const root = resolve(config.directory ?? 'notes')
  const settings = ctx.references.defineSettings(SOURCE_ID, {
    schema: settingsSchema, defaults: { extensions: ['.md', '.txt'] },
  })

  const notes = async (): Promise<Note[]> => {
    if ((await stat(root).catch(() => undefined))?.isDirectory() !== true) throw referenceError('SOURCE_UNAVAILABLE', 'The notes folder is missing.')
    const wanted = new Set(settings.get().extensions)
    const names = (await readdir(root)).filter(entry => wanted.has(extname(entry).toLowerCase()))
    const rows = await Promise.all(names.map(async entry => ({ id: entry, title: entry, updatedAt: (await stat(join(root, entry))).mtimeMs })))
    return rows.sort((a, b) => b.updatedAt - a.updatedAt)
  }

  ctx.effect(() => ctx.references.registerPlugin(defineReferenceSource({
    source: SOURCE_ID,
    usage: 'Markdown and text notes from one folder. Ids are file names such as plan.md; read one for its paragraphs.',
    async list(query) {
      const needle = query.toLocaleLowerCase()
      return { items: (await notes()).filter(note => note.title.toLocaleLowerCase().includes(needle)) }
    },
    // The whole folder at once: the @ menu filters it in the browser on every keystroke.
    async catalog() {
      return { items: await notes(), complete: true }
    },
    async load(id) {
      // Ids are file names inside `root`, never paths.
      if (id.includes('/') || id.includes('\\') || id.startsWith('.')) throw referenceError('NOT_FOUND', `not a note: ${id}`)
      if (!settings.get().extensions.includes(extname(id).toLowerCase())) throw referenceError('SOURCE_DISABLED', `note type is switched off: ${id}`)
      const text = await readFile(join(root, id), 'utf8').catch(() => { throw referenceError('NOT_FOUND', `no such note: ${id}`, 'relist') })
      const blocks = text.split(/\n{2,}/u).filter(block => block.trim() !== '')
      return { title: id, content: blocks.map(block => ({ role: 'document' as const, text: block })) }
    },
  })), 'reference-notes.source')
}
