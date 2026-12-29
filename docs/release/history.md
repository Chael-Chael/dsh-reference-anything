# Release history

[← Back to README](../../README.md) · [简体中文](./history_zh-CN.md)

### v0.6.0

![Adjust the @ menu right on the settings page: drag to reorder, remove and add groups, change the rows per group; sample content](../../docs/release/0.6.0/demos/settings-menu.gif)

The settings page is now your `@` menu: drag to reorder, click × to remove, type how many rows each group shows, and see the result at once. New installs get a three-step guide. DeepSeek and Kimi can keep a saved sign-in and be read in the background, and Qwen, Qianwen and Doubao web chats are new. Importing requires Chat Import 0.27.3 or a compatible newer version. [Release notes and upgrade guide](../../docs/release/0.6.0/README.md).

### v0.5.2

![Four new local sources; synthetic demo data](../../docs/release/0.5.2/demos/new-local-sources.gif)

Adds oh-my-pi, Copilot VS Code, Copilot CLI and Doubao Desktop references, restores scoped file/session searches with official references, and loads tutorial GIFs remotely on demand. Doubao requires cached local bodies; importing requires Chat Import 0.26.3+. [Release notes](../../docs/release/0.5.2/README.md).


### 0.5.0 Preview · Feature Demos

This update also adds unified local pagination, resumable long-text reads and message/tool search, rechecks source switches on every read, and moves non-local tools to external_reference_list/read. See the [release and migration guide](../../docs/release/0.5.0/README.md). See also the [v0.5.1 compatibility fixes](../../docs/release/0.5.1/README.md).

#### Import Past Conversations into DSH and Pick Up Where You Left Off

Want to continue an existing local session without copying and pasting chat logs or treating old threads purely as static context?

Now, when you find a local session in the `@` menu, you have two ways to use it:
- **Reference as context (`Enter`)**: Insert the session directly as a reference;
- **Import and continue chatting (`Tab`)**: Open the action menu, select **Import**, and confirm to bring the entire conversation history into DSH and keep chatting seamlessly! (Prefer a faster workflow? You can disable the confirmation prompt in Settings.)

> 💡 **Note**: Importing requires `dsh-chat-import` v0.27.3 or a compatible newer version to be installed and enabled.

![Press Enter to reference a session, or Tab to open the action menu and import history; uses mock data.](../../docs/release/0.5.0/demos/agent-import.gif)

#### One-Click Upgrade for `dsh-chat-import` Right from the Menu

If an outdated version of `dsh-chat-import` prevents you from using chat import or handoff summaries, you no longer need to update it manually.

Simply click the **upgrade prompt** right inside the menu to update to v0.27.3 or later. If prompted after the upgrade, restart DSH to apply the changes.

![Upgrade dsh-chat-import from the menu and view the simulated restart prompt in settings.](../../docs/release/0.5.0/demos/chat-import-upgrade.gif)

#### Type `@plugin:` to Reference Installed Plugins Directly

Want your Agent to troubleshoot a plugin issue or inspect its source code? Digging through deep system folders just to find the installation path is a hassle.

Now you can simply type `@plugin:`, search for the plugin name, and press `Enter` to pass its installation directory straight to the Agent (supports all plugins currently installed in your DSH environment).

![Filter local plugins in the @plugin: menu and press Enter to insert the plugin directory reference.](../../docs/release/0.5.0/demos/local-plugins.gif)

#### Custom Shortcuts to Narrow Down Your Search Scope Instantly

Tired of scrolling through a cluttered `@` menu full of files, folders, and different sources just to find a past conversation?

You can now assign **custom shortcuts** to different chat sources in Settings (multiple shortcuts can be separated by commas), allowing you to filter by category and narrow down your search scope right as you type:
- **Search across a combined group**: Not sure where a conversation happened? Assign the same shortcut (e.g., `chat`) to both Local Agents and Web Chats, then type `@chat:` to narrow your search exclusively to those sources;
- **Target a specific source**: When you know exactly where to look, use a dedicated shortcut like `@codex:` to filter exclusively for Codex sessions.

![Configure shared shortcuts in settings, then search sessions using both shared and source-specific shortcuts.](../../docs/release/0.5.0/demos/shortcuts.gif)

#### Browse Folders Directly in the `@` Menu — No Need to Type Full Paths

Want to reference a deeply nested folder without memorizing or typing out its full path?

You can now navigate folder hierarchies directly inside the `@` file menu:
- **Open subfolder**: Select a folder and press `Tab` to step inside;
- **Go back**: Use the breadcrumb navigation bar at the top of the menu;
- **Insert reference**: Press `Enter` on your target folder to insert it directly into your chat.

![Press Tab in the file menu to enter subdirectories, navigate back, and press Enter to reference a folder.](../../docs/release/0.5.0/demos/folders.gif)

- **2026-10-12 · v0.4.4** — Added local plugin discovery to the `@` menu, configurable source and provider shortcuts, improved picker icons and folder insertion, and added the `model` command entry.

- **2026-10-06 · v0.4.3** — Reference Anything now supports DSH Desktop! Enjoy a refreshed and optimized settings page!

- **2026-09-28 · v0.4.2 — Important update** — Fixed a fatal plugin compatibility error with the current DSH interface. During plugin loading, DSH now requires every strict `agentSearch` registration codec to provide a `create()` validator factory; v0.4.1 supplied only validation rules, so DSH rejected the plugin before search could run. This release adds the required factory and fixes command icon sizing plus bilingual command labels in the native picker.

- **2026-09-25 · v0.4.1** — We're back!!🎉🎉 Improved local-agent session titles by reading Codex's own `session_index.jsonl` and added Pi/Codex title support. Restored the native DSH handling for `@` menu group headings to avoid translucent overlap and unnecessary custom blur rendering; bounded index reads to 16 MiB for predictable resource use.

- **2026-09-03 · v0.4.0** — **Compatibility: DSH `>=0.2.0-rc.2`.** Migrated Skills discovery to the DSH RC1 Skills Remote, restored historical reference grants through the RC1 Session snapshot API, and verified the plugin against DSH `0.2.0-rc.2`.
