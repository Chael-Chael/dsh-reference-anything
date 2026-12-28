/** Remote for the core plugin: one settings object, loaded sources, and package updates. */
import type { Context } from '@deepseek-ai/cordis'
import { TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { REMOTE_SERVICE_KEYS } from './contract.ts'
import { LOCAL_PLUGIN_SETTINGS_ID, type LocalPluginSettings } from './local-plugin-settings.ts'
import { defaultMenuSettings, menuSettingsSchema, type MenuSettings } from './menu-settings.ts'
import { isFreshInstall, onboardingSchema, type OnboardingRecord } from './onboarding.ts'
import { memorySettings, type SourceSettingsHandle } from './settings.ts'
import { referenceAnythingDomainSpec, settingsRecordSchema, type SettingsRecord } from './store/spec.ts'
import { PACKAGE_NAME, PackageUpdateManager, type PackageUpdateResult, type PackageUpdateStatus } from './update.ts'
import { ReferenceAnythingError } from './errors.ts'
import type { GuideState, OnboardingStatus } from './wire.ts'
import { MENU_CATALOG_MAX, type ReferenceMenuCatalog, type ReferenceMenuItem, type ReferenceMenuSource } from './reference-source.ts'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type {} from './index.ts'
import type {} from './sources/web-chat/index.ts'
import type {} from './sources/local-agent/index.ts'
import type {} from './sources/cloud-drive/index.ts'

/** Settings handles owned by the plugin that mounts this Remote. */
export interface RemoteSettings {
  readonly menu: SourceSettingsHandle<MenuSettings>
  readonly onboarding: SourceSettingsHandle<OnboardingRecord>
}

export class ReferenceAnythingRemote extends TypertRemoteService {
  private readonly owned: RemoteSettings
  private readonly packageUpdates: PackageUpdateManager

  constructor(ctx: Context, owned?: RemoteSettings, packageUpdates?: PackageUpdateManager) {
    super(ctx, REMOTE_SERVICE_KEYS.core)
    this.owned = owned ?? {
      menu: memorySettings(menuSettingsSchema, defaultMenuSettings()),
      onboarding: memorySettings(onboardingSchema, { guide: 'none' }),
    }
    this.packageUpdates = packageUpdates ?? createPackageUpdates(ctx)
  }

  /** Ids of the reference sources and settings currently loaded. */
  sources(signal: AbortSignal): string[] {
    signal.throwIfAborted()
    const references = this.ctx.get('references')
    return references ? [...new Set([...references.sourceIds(), ...references.settingsIds()])] : []
  }

  /**
   * A source's whole `@` menu list, for sources built with `defineReferenceSource`.
   * Metadata only: nothing here grants reading. A source without a catalog
   * answers an empty, incomplete one so the menu falls back to {@link referenceSearch}.
   */
  async referenceCatalog(input: { source: string }, signal: AbortSignal): Promise<ReferenceMenuCatalog> {
    const menu = this.menuOf(input.source)
    if (!menu.catalog) return { items: [], complete: false }
    const value = await menu.catalog(signal)
    return { items: value.items.slice(0, MENU_CATALOG_MAX), complete: value.complete && value.items.length <= MENU_CATALOG_MAX }
  }

  /** One `@` menu search in a source; same rows as its `list`. */
  async referenceSearch(input: { source: string; query: string; limit: number }, signal: AbortSignal): Promise<ReferenceMenuItem[]> {
    const menu = this.menuOf(input.source)
    if (!menu.search) return []
    return [...await menu.search(input.query, Math.max(1, Math.min(100, input.limit)), signal)].slice(0, input.limit)
  }

  private menuOf(source: string): ReferenceMenuSource {
    const menu = this.ctx.get('references')?.plugin(source)?.menu
    if (!menu) throw new ReferenceAnythingError(`no loaded source ${JSON.stringify(source)} offers an @ menu`, 'SOURCE_UNKNOWN')
    return menu
  }

  updateStatus(signal: AbortSignal): Promise<PackageUpdateStatus> { return this.packageUpdates.status(signal) }
  checkUpdate(signal: AbortSignal): Promise<PackageUpdateStatus> { return this.packageUpdates.check(signal) }
  async installUpdate(signal: AbortSignal): Promise<PackageUpdateResult> {
    if (this.ctx.get('referenceChatHistory')?.sync.isRunning()) {
      throw new ReferenceAnythingError('wait for the current conversation sync to finish before updating', 'REFERENCE_SYNC_IN_PROGRESS')
    }
    return this.packageUpdates.update(signal)
  }

  /** Whether this is a new installation, and how far the first-run guide got. */
  onboardingGet(): OnboardingStatus {
    const fresh = isFreshInstall(this.ctx.get('references')?.storedSettings(), this.ctx.get('referenceChatHistory')?.untouched())
    return { ...(fresh === undefined ? {} : { fresh }), guide: this.owned.onboarding.get().guide }
  }

  private guideWrites = Promise.resolve()

  /** Serialize writes so a delayed start cannot reopen a dismissed guide. */
  async onboardingSet(input: { guide: GuideState }): Promise<OnboardingStatus> {
    const write = this.guideWrites.then(async () => {
      const current = this.owned.onboarding.get().guide
      if (current === 'finished' || current === 'skipped') return
      await this.owned.onboarding.update({ guide: input.guide })
    })
    this.guideWrites = write.catch(() => {})
    await write
    return this.onboardingGet()
  }

  /**
   * One settings object for the current settings panel, assembled from each
   * loaded source's own settings. A source that is not loaded contributes its
   * defaults and ignores what is submitted for it.
   */
  settingsGet(): SettingsRecord {
    const webChat = this.ctx.get('referenceChatHistory')?.getSettings()
      ?? settingsRecordSchema.parse(referenceAnythingDomainSpec.global.initial)
    const agents = this.ctx.get('referenceLocalAgents')?.preferences.get()
    const drives = this.ctx.get('referenceCloudDrive')?.preferences.get()
    const menu = this.owned.menu.get()
    const plugins = this.ctx.get('references')?.settingsOf(LOCAL_PLUGIN_SETTINGS_ID) as LocalPluginSettings | undefined
    const { cloudDriveDownloadDirectory: _directory, enabledDriveMounts: _mounts, enabledAgents: _agents, agentDirectories: _directories, picker: _picker, ...webChatOwn } = webChat
    return settingsRecordSchema.parse({
      ...webChatOwn,
      enabledAgents: agents?.enabledAgents ?? webChat.enabledAgents,
      agentDirectories: agents?.agentDirectories ?? {},
      cloudDriveDownloadDirectory: drives?.downloadDirectory ?? '',
      ...(drives?.enabledMounts === undefined ? {} : { enabledDriveMounts: drives.enabledMounts }),
      picker: {
        ...menu,
        agents: { ...menu.agents, ...(agents ? { showImport: agents.showImport, showSummary: agents.showSummary, skipConfirmation: agents.skipConfirmation } : {}) },
        plugins: { ...menu.plugins, ...(plugins ? { onlyLive: plugins.onlyLive, showDeepSeek: plugins.showDeepSeek } : {}) },
      },
    })
  }

  /** Split one submitted settings object back into each loaded source's own settings. */
  async settingsUpdate(value: SettingsRecord): Promise<SettingsRecord> {
    const settings = settingsRecordSchema.parse(value)
    // The download directory is validated first: it is the one field whose
    // rejection must leave every other setting unsaved.
    const drives = this.ctx.get('referenceCloudDrive')
    if (drives) {
      await drives.updatePreferences({
        downloadDirectory: settings.cloudDriveDownloadDirectory,
        ...(settings.enabledDriveMounts === undefined ? {} : { enabledMounts: settings.enabledDriveMounts }),
      })
    }
    const webChat = this.ctx.get('referenceChatHistory')
    if (webChat) await webChat.updateSettings({ ...webChat.getSettings(), ...settings, cloudDriveDownloadDirectory: webChat.getSettings().cloudDriveDownloadDirectory })
    const agents = this.ctx.get('referenceLocalAgents')
    if (agents) {
      await agents.preferences.update({
        enabledAgents: settings.enabledAgents, agentDirectories: settings.agentDirectories ?? {},
        ...(settings.picker ? { showImport: settings.picker.agents.showImport, showSummary: settings.picker.agents.showSummary, skipConfirmation: settings.picker.agents.skipConfirmation } : {}),
      })
    }
    if (settings.picker) {
      await this.owned.menu.update(settings.picker)
      if (this.ctx.get('references')?.settingsIds().includes(LOCAL_PLUGIN_SETTINGS_ID)) {
        await this.ctx.references.updateSettings(LOCAL_PLUGIN_SETTINGS_ID, { onlyLive: settings.picker.plugins.onlyLive, showDeepSeek: settings.picker.plugins.showDeepSeek })
      }
    }
    return this.settingsGet()
  }
}

/**
 * The package updater. After an update, the Web-chat source (when loaded)
 * reinstalls its OpenCLI adapter from the new package.
 */
export function createPackageUpdates(ctx: Context): PackageUpdateManager {
  return new PackageUpdateManager({
    afterInstall: async (profileDir, _version, signal) => {
      await ctx.get('referenceChatHistory')?.installAdapterFrom(pathToFileURL(join(profileDir, 'node_modules', PACKAGE_NAME, 'opencli-plugin')).href, signal)
    },
  })
}
