# Bundled conversation scanners and readers

Derived from [dsh-chat-import](https://github.com/Nwflower/dsh-chat-import), npm
0.27.3 (MIT). `upstream-sha256.json` records the exact version and source hashes.
Both generated bundles include fzstd (MIT); `LICENSE` and `LICENSE.fzstd` ship
with the package. Upstream paths in comments are not runtime dependencies.

`parsers.mjs` exposes preview-based text/image reading and default roots.
`scanners.mjs` reuses all upstream source descriptors and SQLite summary readers.
The scan entry provides filesystem-only access and runs in `scan-worker.mjs`,
without plugin registration or session mutations. The host caches metadata for
30 seconds; missing paths are empty, while permission/database errors are warnings.
Import status is not inferred locally: Reference Anything asks the optional
Chat Import API separately. Import and summaries also remain API operations.

Local patches expose preview content, preserve Trae message parts, export the
upstream database-summary table, and replace a dynamic Trae scanner import with
a static named import so mutation code can be removed by tree shaking.
The generator rejects leaked mutation code and changed patch anchors.
Antigravity IDE typed tool results (directory/file reads, code actions,
subagents, commands and searches) are matched by tool name rather than discarded
as missing background output; GENERIC results keep their existing handling.
Async sidecar reports only supplement GENERIC results, never replace typed output.
Hermes SQLite and JSONL reads preserve tool-only assistant messages, OpenAI-style
function calls, and role=tool results. Results are associated by call ID, including
parallel calls; string arguments and result text remain unchanged.

Reading one OpenCode (both table layouts), Goose, Crush or Hermes session skips the
other sessions of the same database: they are neither loaded nor parsed, so a
malformed row fails only its own session. MiMo Code and TeleAgent share the OpenCode
reader and gain the same, as do Kilo Code, ZCode, openCoWork and Zed (whose compressed
rows are still loaded, but only the selected one is decompressed).

Upstream names an openCoWork source session `legacy-<id>` or `next-<id>`, while its scanner
lists the plain id. The patch keeps the plain id, so listed and saved references open.

The 0.26.3 snapshot adds Copilot VS Code, Copilot CLI and Doubao Desktop.
Doubao reads cached local IndexedDB bodies only. Its directory entries must be
regular files, and child-file fingerprints invalidate revisions and availability
checks when the database changes. Background availability checks leave databases
larger than 8 MiB unknown instead of eagerly parsing them.

The 0.27.3 snapshot adds jcode and Cherry Studio. Trae CN is left out: its database is encrypted,
needs keys the user supplies, and upstream reads it by writing a decrypted copy of the chats to disk.

## Update from upstream

1. Download/build the desired upstream version in a separate directory (or use
   an installed npm package directory). Do not overwrite the running Desktop plugin.
2. Run `npm run vendor:sync -- <built-dsh-chat-import-directory>` from this repository.
   This regenerates both bundles and their shared version/hash manifest. Normal
   builds never download upstream or inspect another installed plugin.
3. Review source/version/license changes, then run `npm run agent:verify` and
   test the Web profile with Chat Import disabled and enabled. The catalog test
   detects new upstream formats that need settings/icon/type support here.
4. Ship the verified snapshot in a new Reference Anything release. Users receive
   upstream changes when updating Reference Anything, not automatically at runtime.

Parsing a reference may read its whole source before returning a page (see above for
the databases that read one session only). Images
require recoverable bytes or a valid attachment; unavailable images are reported.

The structured read projection numbers body messages independently of tools,
links tool records and images to those numbers, and hashes normalized source
content before applying presentation budgets. The host adds original-file
fingerprints/version checks. This projection is used for automatic send-time
previews and numeric read/search/image calls; it retains no parsed-body cache.
