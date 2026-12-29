import { build } from 'esbuild'
import { expect, it } from 'vitest'
import { extraZodLocales, zodEnglishOnly } from '../scripts/zod-english.mjs'

// Every kind of message zod's English locale words differently, plus the real wire schemas.
const entry = `
  import { z } from 'zod'
  import { settingsRecordSchema, pickerSettingsSchema } from './src/wire.ts'
  import { healthSchema, searchResultSchema, openListDriverSchema } from './src/contract.ts'
  const cases = [
    [z.string(), 1], [z.number(), 'a'], [z.number(), NaN], [z.number().int(), 1.5], [z.boolean(), null], [z.date(), new Date(NaN)],
    [z.string().min(3), 'a'], [z.string().max(1), 'ab'], [z.string().length(2), 'a'], [z.array(z.string()).min(2), ['a']],
    [z.number().min(1), 0], [z.number().max(1), 2], [z.number().multipleOf(2), 3], [z.enum(['a', 'b']), 'c'], [z.literal('a'), 'b'],
    [z.string().url(), 'x'], [z.string().email(), 'x'], [z.string().datetime(), 'x'], [z.string().regex(/a/), 'x'],
    [z.string().startsWith('a'), 'x'], [z.object({ a: z.string() }).strict(), { a: 'a', b: 1 }], [z.union([z.string(), z.number()]), null],
    [z.discriminatedUnion('k', [z.object({ k: z.literal('a') })]), { k: 'b' }], [z.record(z.string(), z.number()), { a: 'b' }], [z.set(z.string()).min(1), new Set()],
    ...[settingsRecordSchema, pickerSettingsSchema, healthSchema, searchResultSchema, openListDriverSchema].flatMap(schema => [[schema, {}], [schema, null], [schema, { profile: 1, extra: 1 }]]),
  ]
  export const texts = cases.map(([schema, value]) => schema.safeParse(value).error?.message ?? 'accepted')
`
async function bundle(options) {
  const { metafile, outputFiles } = await build({
    stdin: { contents: entry, resolveDir: process.cwd(), loader: 'ts' }, bundle: true, write: false, metafile: true, format: 'cjs', platform: 'browser', ...options,
  })
  // A page can hold several zod copies with one shared language setting; start each run without one.
  delete globalThis.__zod_globalConfig
  const module = { exports: {} }
  Function('module', 'exports', outputFiles[0].text)(module, module.exports)
  return { texts: module.exports.texts, extra: extraZodLocales(metafile), size: outputFiles[0].contents.length }
}

it('keeps every validation message while bundling only the English texts', async () => {
  const before = await bundle({})
  const after = await bundle({ plugins: [zodEnglishOnly], minifyWhitespace: true, minifySyntax: true })
  expect(after.texts).toEqual(before.texts)
  expect(after.texts.join()).toContain('Invalid input: expected string, received number')
  expect(before.extra.length).toBeGreaterThan(40)
  expect(after.extra).toEqual([])
  expect(before.size - after.size).toBeGreaterThan(250_000)
})
