[中文](#cn-060) | [English](#en-060)

本版本汇总了自 `v0.5.2` 以来的主要变更：重做设置页，增加新手引导和历史推荐，网页对话更少依赖浏览器。**从旧版升级请先看「升级须知」。**

<h3 id="cn-060">新增功能</h3>

- **设置页就是 `@` 菜单。** 拖动分组调整顺序，点 × 拿掉，点底部的名称加回来；直接输入每组显示几条，留空则全部显示。改动立刻反映在页面上的示例菜单里。

![在设置页直接调整 @ 菜单：拖动排序、拿掉和加回分组、改每组条数；使用示例内容](demos/settings-menu.gif)

- **三步新手引导。** 首次安装后选择来源、连接网页对话、试一次 `@`。可以随时跳过，也可以在设置页的「帮助」里重新打开。
- **写草稿时推荐相关历史。** 输入框上方最多出现两条与草稿相关的历史对话，点一下就引用，点 × 不再推荐。只推荐已启用的来源。
- **DeepSeek、Kimi 可以在后台读取。** 点「连接账号」后，登录凭据保存在系统密钥库，之后不需要一直开着浏览器。凭据过期后需要重新连接。
- **新增网页对话来源：Qwen 国际版、千问国内版、豆包。** 需要先连接账号。Qwen 和千问目前读取普通历史，豆包读取最近一页；项目、归档和附件尚未完整支持。
- **新增本地来源：CodeBuddy Code、CodeArts、openCoWork、Cherry Studio、jcode。** 内置来源增至 38 种。Cherry Studio 和 jcode 默认关闭。
- **可以引用 DeepSeek 网页对话里上传的文件和图片。**
- **第三方可以为 `@` 菜单增加来源。** 插件提供 `dsh-reference-anything/sdk`，附有示例和开发文档。

### 体验优化

- `@` 菜单每组默认先显示 3 条，输入关键词后显示更多，更容易看全各个分组。
- 重启后第一次打开 `@` 时，本地对话出现得更快。在一台有 1,358 个 Codex 会话的电脑上，从 9–15 秒缩短到约 0.35 秒。
- 关闭的本地 Agent 不再扫描，也不再计数。
- 新安装时网页平台默认都不开启，连接哪个才启用哪个。

### 问题修复

- 网页对话列表没有读完整时，不再把没读到的对话当成已删除。
- 连接网页账号不再重置 `@` 菜单和本地 Agent 的设置。
- 修复部分使用数据库保存记录的本地 Agent 首次读取失败。
- 网盘数据文件夹没有权限时会尝试自动修复；修复不了会说明怎么处理。

### 其他变更

- **升级须知**
  - 没有调整过分组顺序的用户，会换成新的默认顺序：文件和本地 Agent 在前，命令和技能在后。自己调整过的顺序、条数和快捷短语，以及已启用的网页平台都会保留。
  - 导入会话和交接摘要需要 Chat Import 0.27.3 或更新兼容版本；扫描和引用不受影响。
  - 模型现在统一用一个 `reference` 工具读取所有来源，原来的 `reference_*` 和 `external_reference_*` 工具已移除。如果你在提示词或脚本里写过旧工具名，需要改掉。
  - 插件详情页的组件从 11 个精简为 7 个，四个来源各对应一个开关。关闭网盘时，插件启动的 OpenList 也会停止。
  - 仅当你在 `cordis.patch.yml` 里手动改过组件配置时：`reference-mention` 改名为 `reference-prestep`；`reference-openlist` 并入 `reference-cloud-drive`；`reference-anything-web` 并入 `references`；`reference-file` 和 `reference-chat-import-runtime` 已移除。
- 随插件安装的 OpenCLI 更新到 2.1.0，内置本地读取器更新到 Chat Import 0.27.3。

<h3 id="en-060">New Features</h3>

This release includes the main changes since `v0.5.2`: a redesigned settings page, a first-run guide, suggestions from your history, and web chats that depend less on the browser. **If you are upgrading, read "Upgrade notes" first.**

- **The settings page is your `@` menu.** Drag groups to reorder them, click × to remove one, and click a name at the bottom to add it back. Type how many rows each group shows, or leave the box empty to show all. The sample menu on the page updates at once.

![Adjust the @ menu right on the settings page: drag to reorder, remove and add groups, change the rows per group; sample content](demos/settings-menu.gif)

- **A three-step first-run guide.** After a new install, choose sources, connect web chats, and try `@` once. Skip it at any time, or reopen it from Help on the settings page.
- **Related history while you write.** Up to two past conversations related to your draft appear above the input box. Click one to reference it, or × to stop suggesting it. Only enabled sources are suggested.
- **DeepSeek and Kimi can be read in the background.** After you click Connect account, the sign-in is kept in the OS keyring and the browser no longer has to stay open. Reconnect when it expires.
- **New web chat sources: Qwen (international), Qianwen (China) and Doubao.** Connect the account first. Qwen and Qianwen currently read ordinary history and Doubao reads the most recent page; projects, archives and attachments are not fully supported.
- **New local sources: CodeBuddy Code, CodeArts, openCoWork, Cherry Studio and jcode,** bringing the bundled catalog to 38 formats. Cherry Studio and jcode are off by default.
- **Reference files and images uploaded to DeepSeek web chats.**
- **Third parties can add sources to the `@` menu.** The plugin provides `dsh-reference-anything/sdk`, with an example and a developer guide.

### Improvements

- Each `@` menu group shows 3 rows until you type a keyword, so more groups fit on screen.
- Local conversations appear sooner the first time you open `@` after a restart. On a computer with 1,358 Codex sessions, the wait fell from 9–15 seconds to about 0.35 seconds.
- Local Agents that are off are no longer scanned or counted.
- On new installs, every web platform starts off and is enabled only when you connect it.

### Bug Fixes

- An incomplete web chat listing no longer marks the chats it missed as deleted.
- Connecting a web account no longer resets the `@` menu and local Agent settings.
- Fix the first read failing for some local Agents that store history in a database.
- When the cloud drive data folder cannot be read, the plugin tries to repair its permissions, and explains what to do if that fails.

### Chores

- **Upgrade notes**
  - If you never changed the group order, you get the new default: files and local Agents first, commands and skills last. Your own order, row counts and shortcuts, and the web platforms you enabled, are kept.
  - Importing sessions and handoff summaries require Chat Import 0.27.3 or a compatible newer version. Scanning and references are not affected.
  - The model now reads every source through one `reference` tool. The former `reference_*` and `external_reference_*` tools are gone; update any prompts or scripts that name them.
  - The plugin's component list shrinks from 11 entries to 7, with one switch for each of the four sources. Turning cloud drives off also stops the OpenList process the plugin started.
  - Only if you edited component config in `cordis.patch.yml`: `reference-mention` is now `reference-prestep`; `reference-openlist` is part of `reference-cloud-drive`; `reference-anything-web` is part of `references`; `reference-file` and `reference-chat-import-runtime` are removed.
- Update the bundled OpenCLI to 2.1.0 and the bundled local reader to Chat Import 0.27.3.

Full Changelog: [v0.5.2...v0.6.0](https://github.com/Chael-Chael/dsh-reference-anything/compare/v0.5.2...v0.6.0)
