/**
 * What a third-party reference source needs from Reference Anything.
 *
 * Types for both halves of a source plugin, plus the one helper the browser
 * half needs to insert a reference. Safe to import from Host and browser code:
 * nothing here touches Node.
 *
 * Host half: inject `references`, then either
 * `ctx.references.registerPlugin(defineReferenceSource({ source, load, list }))`
 * with `defineReferenceSource` from `dsh-reference-anything/source` (the
 * `reference` tool's list/search/read come from it), or the older
 * `ctx.references.registerSource(...)`, which the core wraps the same way. For
 * user settings, `ctx.references.defineSettings(...)`.
 * Browser half: inject `referenceSources`, then
 * `ctx.effect(() => ctx.referenceSources.register(defineReferenceGroup({ id, label, source })))`.
 * The core answers the group's menu from the Host source's `catalog` or
 * `list`; no Remote of your own is needed.
 *
 * @module dsh-reference-anything/sdk
 */
// Bring `ctx.references` and `ctx.referenceSources`. tsc drops `import type {}` from sdk.d.ts.
export type {} from './index.ts'
export type {} from './client/source-registry.ts'
import { encodeReferenceUri } from './uri-codec.ts'

export type {
  ConversationItem,
  ReferenceAttachmentCapability,
  ReferenceAttachmentPayload,
  ReferenceRef,
  ReferenceSnapshot,
  ReferenceSource,
  ReferenceSummary,
  ReferenceWindow,
} from './types.ts'
export type {
  ReferenceArgs, ReferenceArgSpec, ReferenceCall, ReferenceDoc, ReferenceDocChild, ReferenceDocItem, ReferenceDocListing,
  ReferenceFileOptions, ReferenceFileResult, ReferenceListItem, ReferenceListResult, ReferenceOp, ReferencePreview,
  ReferenceReadAs, ReferenceReadResult, ReferenceRetry, ReferenceRole, ReferenceSearchHit, ReferenceSearchResult,
  ReferenceMenuCatalog, ReferenceMenuItem, ReferenceMenuSource,
  ReferenceSourceDefinition, ReferenceSourceDescription, ReferenceSourcePlugin, ReferenceTextItem, ReferenceTextResult, ReferenceToolCode,
} from './reference-source.ts'
export type { SourceSettingsDefinition, SourceSettingsHandle } from './settings.ts'
export type { ReferenceGroup, ReferenceGroupOptions, ReferenceGroupRegistry, ReferenceMenuQuery } from './client/source-registry.ts'
export type { PickerSourceOptions } from './client/source.ts'
export type { ReferenceAnythingError, ReferenceErrorCode } from './errors.ts'
export { encodeReferenceUri }

export { defineReferenceGroup, filterMenuCatalog, formatReferenceMention, scopedGroupQuery } from './client/reference-group.ts'
export type { ReferenceGroupDefinition } from './client/reference-group.ts'
