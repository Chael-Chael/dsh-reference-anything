import { dirname } from 'node:path'

const localeIndex = /[\\/]zod[\\/]v4[\\/]locales[\\/]index\.js$/

/**
 * esbuild plugin: bundle only zod's English texts, the ones zod itself turns
 * on. `import { z } from 'zod'` otherwise carries all of its languages, and
 * nothing here ever selects another one. `import * as z` is no way out: esbuild
 * then drops the call that turns English on, and errors lose their detail.
 */
export const zodEnglishOnly = {
  name: 'zod-english-only',
  setup(build) {
    build.onLoad({ filter: localeIndex }, args => ({ contents: 'export { default as en } from "./en.js"', resolveDir: dirname(args.path) }))
  },
}

/** Bundled zod languages other than English, e.g. after a zod upgrade moved its files. */
export function extraZodLocales(metafile) {
  return Object.keys(metafile.inputs).filter(path => /[\\/]zod[\\/].*[\\/]locales[\\/]/u.test(path) && !/[\\/](?:en|index)\.js$/u.test(path))
}
