# 详细说明

[← 返回 README](../README_zh-CN.md) · [English](./guide.md)

## 📦 安装

当前版本为 **v0.6.0**，包声明的 DSH SDK 最低版本为 **`0.2.0-rc.2`**。

### 官方桌面端

默认由 Reference Anything 接管原生引用。如果你在 Profile 中显式启用官方 `ui-reference`，重启 DSH 并重新加载页面后，原生引用交由官方处理，RA 自动隐藏重复的文件、DSH 会话候选；此前插入的 RA 文件和会话引用仍可使用，其他 RA 来源不受影响。

官方文件和会话分组遵循 RA 的显示开关与独立排序，并支持折叠显示条数与展开/收起，包括方向键、Enter 和 Tab 操作；引用插入、复制与预览继续由官方处理。选择“不折叠（原生）”可显示完整列表；遇到不支持的候选格式时也会退回完整列表。

Tab 进入文件目录后，RA 暂停其他来源搜索，菜单只显示文件；返回根级后恢复其他来源。展开/收起操作使用灰色文字。

从 [DeepSeek Harness 官网](https://www.deepseek.com/en/harness/) 下载官方桌面端，打开 **插件（Plugins）→ 添加插件（Add plugin）**，输入 `dsh-reference-anything` 并按提示安装、启用。完成后重启 DSH（如有提示），再打开 **设置 → Reference Anything**。

桌面端使用独立的插件 Profile；Web Profile 中安装的插件不会自动启用到桌面端。详见[官方桌面端说明](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/desktop/README.md)。

### DSH Market

打开 [Reference Anything 的 DSH Market 页面](https://dshmarket.com/zh/p/Chael-Chael/dsh-reference-anything/)，或在已安装的 DSH Market 中搜索 `dsh-reference-anything` 并安装。尚未安装市场时，桌面端使用 **添加插件** 安装 `dshmarket`；Web 用户执行：

```powershell
dsh plugin --profile web add dshmarket
```

### Web 端

在侧栏打开 **插件 → 添加插件**，输入 `dsh-reference-anything`，点 **安装**，完成后点 **立即启用**。也可以用命令行：

```powershell
dsh plugin --profile web add --allow-build=@jackwener/opencli dsh-reference-anything
```

`--allow-build` 允许随插件安装的 OpenCLI 运行安装脚本。不加的话，pnpm 11 会中止安装，插件也不会启用。

安装入口提供的版本以对应渠道为准；本文描述 v0.6.0 功能。

### 可选：连接网页 AI 对话

仅网页对话需要此步骤。本地来源可直接使用；请先在浏览器登录所需平台。OpenCLI 随插件安装，适配器安装仍需要可用的 npm。

安装 DSH 插件后，打开 DSH 的 **设置 → 引用万物**（如果尚未出现，请先重启 DSH），在「网页端 AI 对话」一行点**「连接平台」**，选择平台后点击**「一键安装」**：它会使用随插件安装和升级的 OpenCLI 2.1.0；随后安装插件包内附带的六个平台适配器，启动或刷新 Browser Bridge，并打开 OpenCLI Browser Bridge 扩展的 [Chrome Web Store 安装页](https://chromewebstore.google.com/detail/opencli/ildkmabpimmkaediidaifkhjpohdnifk)。在商店页确认安装后，回到设置页点击「重新检查」；每个仍未通过的检查项旁都会显示对应的恢复操作。

如需使用自定义全局 OpenCLI，可手动安装，并在设置的 OpenCLI 可执行文件中填写其完整路径；默认 opencli 始终使用插件依赖：

```powershell
npm install --global "@jackwener/opencli@2.1.0"
opencli plugin install file:///C:/path/to/dsh-reference-anything/opencli-plugin
opencli daemon restart
```

请将示例中的 `C:/path/to/dsh-reference-anything` 替换为仓库所在路径。浏览器扩展无法由网页静默安装，必须通过 Chrome Web Store（或从 [OpenCLI Releases](https://github.com/jackwener/opencli/releases) 下载后手动选择 “Load unpacked”）确认安装。如果浏览器阻止自动打开商店，设置页会保留可点击的备用链接。如果 OpenCLI 发现多个浏览器 Profile，可直接在失败的检查项中选择并应用一个已连接的 Profile。OpenCLI 随插件升级；浏览器扩展由浏览器商店单独更新。

## 🚀 使用

Reference Anything 直接向 DSH 原生 `@` 菜单注册八个来源，不会引入一套割裂的搜索界面。设置页就是一份 `@` 菜单：拖动分组调整顺序，点 × 拿掉，点底部的名称加回来；在底栏切换图标风格，输入每组显示几条，留空则全部显示。

1. 在输入框键入 `@` 浏览来源，或输入关键词，例如 `@缓存设计`。
2. 用鼠标选中条目，或用方向键选择后按 `Enter` 插入引用。工作区文件夹按 `Tab` 进入，按 `Enter` 引用。
3. 写下任务并发送，例如：「参考这段 Codex 对话和这个项目目录，检查之前的方案是否已经实现。」

需要网页对话时，先完成上方连接步骤，再从 `@` 菜单或设置页开始同步；浏览器、保存方式和保留时间都在「网页端 AI 对话」这一行里。需要网盘时，在「网盘文件」一行点 **连接网盘**。

默认使用“按需读取正文”模式：本地只保存标题索引，Agent 需要对话内容时才通过浏览器读取正文。若需要离线读取和正文检索，请打开“把网页对话的正文也存到本机”。插件会在加载时检查新版本；可在设置页查看更新日志，安装更新后重启 DSH 即可生效。

功能介绍中的演示图片仅在当前卡片显示时从 GitHub 加载，需要网络连接；图片加载失败不影响阅读文字和翻页。

> [!NOTE]
> DeepSeek、Kimi、Qwen、千问和豆包需要点击 **连接账号**（DeepSeek、Kimi 也可以不连接，继续通过浏览器读取）：首次通过 OpenCLI 读取已登录网页的 token，并使用固定版本 `@napi-rs/keyring@2.1.2` 存入系统密钥库。此后列表、正文和同源附件由 Host 后台读取，不需要浏览器持续开启。token 过期后点击 **重新连接**；**删除已存凭据** 会移除密钥库条目，保留历史索引。Windows 使用 Credential Manager，macOS 使用 Keychain，Linux 要求可用且已解锁的 Secret Service；不可用时明确失败，不降级为明文文件。系统密钥库不提供对同一用户下所有恶意程序的绝对隔离。

> 其他来源或尚未连接 token 的网页对话同步、读取正文时，OpenCLI 可能打开或复用浏览器窗口。请保持窗口可用，直到操作完成；同步速度取决于平台、记录数量和浏览器连接。

### 常用快捷词

以下为当前默认配置；修改快捷词后，以设置页为准。

| 输入 | 用途 |
| --- | --- |
| `@file:README` | 搜索工作区文件和文件夹 |
| `@session:` | 浏览 DSH 历史会话 |
| `@agent:` / `@codex:` | 浏览本地 Agent 历史 / 只看 Codex |
| `@chat:` / `@chatgpt:缓存` | 浏览网页对话 / 搜索 ChatGPT 对话 |
| `@drive:` | 浏览已连接的网盘 |
| `@plugin:` | 查找本地 DSH 插件 |
| `@command:` / `@skill:` | 选择命令 / Skill |

在设置页的 **高级** 中可为分组、网页平台、本地 Agent 和网盘挂载设置快捷词。多个词用逗号分隔：文件分组设置为 `file,f` 后，可用 `@f:README`。同一个快捷词可分配给多个来源，也支持中文全角冒号 `：`。

### 🧩 一个 `@` 菜单，多种来源

`@` 菜单包含八个分组：`Commands`、`Skills`、`Files and folders`、`DSH sessions`、`Local agent conversations`、`External conversations`、`Cloud drive files`、`All local plugins`。网盘分组可逐层浏览通过 OpenList 连接的文件夹和受支持文件；当前仅提供只读访问，连接在设置页中管理。每组默认先显示 3 条，输入关键词后显示更多；可以在设置页改成 1–50 条或全部显示。点“再显示几项”会展开该分组，菜单保持当前滚动位置；外部对话的同步入口固定在分组最前面，同步开始、进行和完成时都会原位更新菜单与可见结果。分组的开关和顺序都在设置页里直接调整。

#### ⌨️ @Commands — DSH 原生命令

输入 `@command:` 可浏览命令；选择后会把 `/command` 交回 DSH 原生斜杠命令流程。

<p align="center"><img src="../images/at-commands.png" alt="通过 @ 菜单浏览 DSH 命令" width="800" /></p>

#### 🛠️ @Skills — DSH 技能库

输入 `@skill:` 可浏览 Skills；选择后会插入 `/skill` 并交给 DSH 原生 Skill 处理。

<p align="center"><img src="../images/at-skills.png" alt="通过 @ 菜单浏览 DSH 技能" width="800" /></p>

#### 📁 @Files and folders — 工作区文件与目录

在输入框键入 `@file:`，通过 DSH 官方 file-reference Remote 浏览文件和文件夹。

<p align="center"><img src="../images/at-files.png" alt="通过 @ 菜单浏览工作区文件和文件夹" width="800" /></p>

**功能**：

- 使用官方 `@path` / `@"含空格的路径"` 语法和规范候选服务
- 文件与文件夹均可插入为原生引用；选中文件夹时，按 `Tab` 进入，按 `Enter` 插入引用

#### 💬 @DSH sessions — DSH 会话历史

在输入框键入 `@session:`，通过 DSH 官方 session-reference Remote 浏览 DSH 会话。

<p align="center"><img src="../images/at-sessions.png" alt="通过 @ 菜单浏览 DSH 会话" width="800" /></p>

选中的会话使用 DSH 规范 `dsh-session:` mention 和原生 session 外观；快照准备与解析继续由 DSH 官方服务负责，而不是由本插件复制实现。

#### 🖥️ @Local agent conversations — 本地 Agent 历史对话

键入 `@agent:`，即可搜索并引用其他本地 Agent 工具保存的历史对话。

v0.6.0 新增 **CodeBuddy Code（`@codebuddy:`）**、**CodeArts（`@codearts:`）**、**openCoWork（`@opencowork:`）**、**Cherry Studio（`@cherrystudio:`）** 和 **jcode（`@jcode:`）**；其中 Cherry Studio 和 jcode 默认关闭，需要在设置中打开。豆包桌面版（`@doubao:`）仅能引用本地已有缓存正文的对话；缺少的对话可先在豆包中打开后再刷新。

全部 38 种来源使用内置的只读扫描器和解析器，代码来自 dsh-chat-import。扫描和引用无需安装 Chat Import。来源开关、附加目录和工作区范围继续生效；设置页显示来源目录、数量和扫描异常。Enter 插入引用，可恢复的图片通过 DSH 附件返回，查看图片需要支持视觉的模型。确认没有正文的会话会隐藏，读取异常的会话仍然保留。本地引用现在保存可读的来源、路径和会话 ID；旧版 URI 协议的本地引用需要重新选择。

发送本地引用时，插件在每条用户消息后附上一个聚合背景。模型通过唯一的 `reference` 工具读取本地会话：`source: "local"`，id 是可读的 `codex:2026/11/13/rollout-….jsonl`（`<agent>[@<扫描位置>]:<相对路径>[#<会话号>]`，不含用户名和绝对路径）。图片和工具调用记录是子项：先 list 该 id，再读取子项，图片用 `as: "image"`。

续读时把不透明的 `next` 原样放进 `args.next`；搜索命中的 `args` 直接交给 read 即从命中处开始。长文本按 Unicode 码点精确续读，不丢字。来源明确提供的历史摘要用 `role: "summary"`，来源限制用英文 `notice`，原始内容不翻译。

`reference-prestep.maxTextBytes` 默认将同一 pre-step 批次的新增引用上下文总量限制在 16 KiB，剩余上下文估算可进一步降低它；`reference-tool.maxTextBytes` 独立限制每次工具文本结果，默认也是 16 KiB。容量未知时只给有界定位与说明，连定位也装不下时明确报错。预览保留最近连续尾段，最新消息过长时给可续读的前缀。图片像素另限 10 MiB。

每次新读取均校验来源开关、允许目录内的真实路径和会话身份。工作目录与当前会话相同的本地会话，模型无需 `@` 即可读取；其他会话必须由用户 `@`。会话继续增长时从头读取不受影响，只有拿旧的 `next` 续读才报 `REVISION_CHANGED`。不保存全文快照或跨调用的完整解析缓存。其他来源使用同一个工具，见下文模型侧协议。

导入状态、会话导入和交接摘要通过可选的 Chat Import API 提供。需要时可在设置页安装或升级独立插件；Reference Anything 不会在启动时自动安装。API 不可用时不显示导入状态，也不影响本地扫描和引用读取。Tab 保留已配置的导入、摘要操作及确认流程。

扫描在独立进程中运行，元数据缓存 30 秒。引用解析仍可能先读取完整来源，再返回一页。源码和图标保留 MIT 许可证（见 `vendor/chat-import-reader/` 和 `images/agents/LICENSE`）。维护者可用 `npm run vendor:sync -- <已构建的-dsh-chat-import-目录>` 同步扫描和解析快照，发布前检查见 vendor README。

<p align="center"><img src="../images/at-local-agents.png" alt="从 @ 菜单浏览本地其他 Agent 的历史会话" width="800" /></p>

**支持的来源：** Claude Code、Codex、Cursor、Gemini CLI、Antigravity、Reasonix、opencode、mimocode、zcode、Grok Build、OpenClaw、Pi、Hermes、Kimi、Kilo Code、Qoder、ChatGPT 导出、WorkBuddy、Qwen Code、Continue、Cline、Goose、DSH 4、Zed、Crush、Teleagent、Trae Work、Vibe、DSH、oh-my-pi、Copilot VS Code、Copilot CLI、豆包桌面版、CodeBuddy Code、CodeArts、openCoWork、Cherry Studio 和 jcode。

**功能：**

- 自动识别历史对话，并显示每个 Agent 的对话数量
- 可独立启用不同 Agent，也可选择自定义历史目录
- 默认搜索全部已识别对话，也可限制为当前工作区
- 发送时自动预览最近正文；按编号补读正文、关联工具细节和图片
- 支持 `@codex:`、`@claude-code:`、`@gemini-cli:` 等 Agent 专属前缀

引用只读，不修改本地记录；导入和交接摘要是通过 Chat Import 提供的独立操作。Claude Code 和 Codex 的解析曾用真实记录验证；其余格式主要通过测试样例验证，实际兼容性可能因工具版本而异。opencode、mimocode 和 zcode 的数据库读取需要 DSH 宿主运行时提供 `node:sqlite`。

#### 🧩 @Local plugins — 本地已安装和已配置的插件

输入 `@plugin:` 搜索插件。设置中还可只显示运行中的插件，或隐藏 DeepSeek 官方插件。在设置页点该分组的 × 可以拿掉它，选择会自动保存。默认开启。

列表读取当前 DSH 加载器合成后的插件条目和生命周期状态，并补充 Profile 声明的插件包及带有 DSH bundle/client 元数据的已安装包，排除普通依赖。运行中、已停用和未运行表示宿主插件条目的状态；没有宿主条目的包显示为未运行。选中插件后会插入名称，以及可解析时的真实本地目录引用。文件访问仍使用 DSH 现有的工具和权限。

#### 🌐 @External conversations — 外部对话平台

支持 ChatGPT、Claude、Gemini、DeepSeek、Grok、Kimi、Qwen 国际版、千问国内版和豆包的历史对话。

后三个平台是 v0.6.0 新增的：先在对应来源卡片连接账号，再同步；凭据仅存系统密钥库，较长的 Cookie 组合分段保存。Qwen/千问目前读取普通历史，豆包读取最近一页；项目、归档、旧消息翻页及附件下载尚未完整支持。不完整列表不会把未出现的会话标为远端已删除。旧用户已有的来源启用选择保持不变。

<p align="center"><img src="../images/at-external-conversations.png" alt="通过 @ 菜单浏览外部对话" width="800" /></p>

“把网页对话的正文也存到本机”可离线读取已同步文本，不代表附件也已离线保存。自动同步和启动时同步默认关闭，可在设置中开启。

**按平台过滤**：

- 使用 `@chatgpt:缓存`、`@claude:重构` 的格式过滤特定平台
- 也接受简写：`@gpt:`、`@ds:` 等
- 单独输入 `@claude` 则列出该平台最近的会话

**搜索能力**：

- **标题匹配**：支持模糊搜索对话标题

- **正文检索**：仅在打开“把网页对话的正文也存到本机”时下可用；标题匹配不足时搜索已同步正文，并在候选行显示匹配片段

- **平台和账号隔离**：按 Provider 和账号作用域分别维护会话历史

- `@` 检索只使用最近一次同步缓存的账号范围，不会为搜索连接浏览器；同步识别到账号切换后，只展示新账号记录，旧账号记录仍可在对话管理中查看和清理

**引用展示**：选中后，草稿中显示带 Provider Logo、可整段删除的 DSH 原生引用；其稳定序列化形式为：
```text
@[ChatGPT·对话标题](dsh-ref:<opaque-base64url>)
```

打开来源 URL 仅发生在 UI 中，URL 不会注入模型上下文。上下文预算允许时，网页对话引用会附带预览；否则模型按需用 `reference` 工具读取正文。

#### ☁️ @Cloud drive files — 通过 OpenList 引用网盘文件

键入 `@drive:`，即可逐层浏览文件夹，并引用通过 OpenList 连接的网盘文件。

常用网盘包括 OneDrive、阿里云盘、百度网盘、夸克、115、123、Dropbox、Google Drive/相册和 Yandex；OpenList 提供的其他网盘也可在同一设置页中配置。

**功能：**

- 一键启用托管 OpenList，也可连接已有的 OpenList 服务
- 在设置页添加和管理网盘挂载，常用网盘支持快捷登录
- 搜索已建立索引的文件，并在 `@` 菜单中逐层浏览目录
- 在搜索结果中显示网盘、路径和文件类型，方便区分同名文件
- 直接读取文本文件；按需下载文档、表格、演示文稿、PDF 和图片
- 可选择并直接打开下载目录
- 显示挂载状态，并支持启用、停用、重新认证、移除和重建搜索索引

---

**通用提示**：

- 分组快捷词用 `:` 分隔，不要用空格：`@` 的候选 token 遇到空格即终止，所以 `@chatgpt 关键词` 会在按下空格时关闭菜单。多词搜索请写成 `@cachedesign` 或 `@cache-design`。
- 没有类型前缀时，仍同时搜索所有分组
- 命令和 Skills 选择后由 DSH 原生斜杠命令流程处理，原生 `/` 面板仍可继续使用
- 把 Picker 切回 DSH 官方文件/会话列表后，所有插件分组都会隐藏，`Local agent conversations` 和 `Cloud drive files` 也不例外。宿主侧来源仍然注册着，已经插入的引用照常展开、`reference` 工具照常可读，只是菜单入口在切回来之前不再出现

## 🔄 @外部对话的实现方式

```text
DSH Web / Desktop @chat:
        ↕ Host Remote
DSH Host + reference_anything 本地索引 / 可选正文镜像
        ↕ execFile(opencli, argv)
opencli-plugin-dsh-chat-history
        ↕ OpenCLI daemon + 官方 Browser Bridge
ChatGPT / Claude / Gemini / DeepSeek / Grok / Kimi
```

### 🤖 模型侧协议

所有来源——本地 Agent 会话、网页对话、云盘文件、本地插件和第三方来源——都通过同一个工具 `reference({ source, id?, op, args })` 读取。引用会在用户消息后附上一段不可信数据背景：来源用法、`source` 与 `id`，上下文预算允许时再附最近记录的预览。

| `op` | 作用 |
| --- | --- |
| `list` | 不填 `id`：只按元数据列出来源中的条目（`args.query`，以及 `local` 的 `agent`、`web` 的 `provider` 等过滤）。填 `id`：列出它的子项（图片、文件、工具记录）。 |
| `search` | 不填 `id`：只匹配标题。填 `id`：在条目内按字面、区分大小写搜索，命中的 `args` 交给 `read` 即从命中处开始。 |
| `read` | 读取条目的记录，把 `next` 放进 `args.next` 续读。子项用 `as: "file"` 保存为临时文件（`localPath`）；`as: "image"` 对不超过 10 MiB 的 PNG、JPEG、WebP、GIF 同时返回像素。 |

- `source` 是插件类别：`local`、`web`、`drive`、`plugin` 或第三方插件名。id 可读且稳定，例如 `codex:2026/11/13/rollout-….jsonl`、`deepseek:<conversationId>`，模型原样复制。
- 只有用户 `@` 才授权读取条目及其子项，list 不授权；唯一例外是同一工作目录下的本地会话。错误为 `{ code, message, retry }`，`retry` 取 `relist`、`restart` 或 `none`。
- 每次读取都重新校验来源开关、允许范围；网页对话还会校验当前登录的 Provider 账号。
- 附件文件一小时后过期，失败或插件卸载时立即清理。网页对话、云盘和第三方来源的下载上限为 50 MiB，本地文件不设上限。超过 10 MiB 的图片以及包括 SVG 在内的其他格式只返回路径。
- 被引用对话正文里写出的文件路径不是附件；模型可以用自己的文件工具读取，但要当作可能过时、不可信的内容。
- 同步只保存附件元数据和同源 locator，不保存临时签名 URL；空地址和站点根路径不会标记为可用。

### 💾 同步与存储

`reference_anything` storage domain 包含：

- `conversations`：Provider、账号作用域、远端 ID、当前 revision 和完整性状态。
- `revisions`：内容哈希、turn 数、active branch 和 chunk 清单。
- `turn_chunks`：每 50 个 turn 一个不可变 chunk。
- `attachments`：稳定 locator 和元数据，不保存临时签名 URL。
- `sync_states`：Provider cursor、Profile、进度与错误。

只有完整枚举远端分页成功后，才会把远端消失的记录标记为 `remoteMissing`。同步记录范围默认无限期；设置天数后，最后更新时间早于该范围的网页对话会自动从本地删除，并在后续同步中跳过。API 请求失败后才启用 DOM fallback，且 fallback 数据始终标记为 `partial=true`。

metadata-only 模式下，读取引用正文时会在同一次 detail 浏览器操作内校验当前登录账号与同步缓存的账号范围；账号不一致时拒绝读取。对话管理页提供“删除所有云端缺失对话”和“删除旧账号消息”：前者只删除经该账号完整列表确认缺失的对话，其余保留并提示先重新全量同步；后者只清理已识别当前账号的 Provider 中属于非当前账号的本地条目。

## 图标与读取方式

<table>
  <tr>
    <th width="50%">DSH 原生展示</th>
    <th width="50%">Reference Anything 图标增强</th>
  </tr>
  <tr>
    <td width="50%"><img src="../images/at-files-native-comparison.png" alt="DSH 原生文件列表" width="100%" /></td>
    <td width="50%"><img src="../images/at-files-enhanced-comparison.png" alt="Reference Anything 文件类型图标增强" width="100%" /></td>
  </tr>
</table>

输入 `@`，即可跨已启用的来源搜索并把选中的引用加入当前任务。不同来源仍保留各自的访问与加载方式：文件通过 DSH 受权限约束的工具读取，DSH 会话沿用原生 session-reference 协议，本地 Agent 对话直接从磁盘流式读取，网盘文件按窗口走网盘自身的 API 取回，外部对话正文则由 Agent 按需读取。

**只有「外部对话」这一组**需要用到你在浏览器里的登录状态：ChatGPT、Claude、Gemini、Grok 通过 OpenCLI 复用已登录的窗口；DeepSeek、Kimi、Qwen、千问、豆包连接账号后，由插件在后台直接读取。默认仅在本地保存对话标题，正文由 Agent 按需获取远端内容；也可以切换至离线镜像模式，在本地保存最新的完整正文。**「本地 Agent 对话」不需要这一整套**——那些记录本来就是你自己磁盘上的文件，这一组直接读取，不开浏览器、不经过 OpenCLI、也不做任何镜像。

> [!NOTE]
> DSH 目前仍处于 Beta 阶段，其底层能力和接口可能随版本迭代而变化，本插件的功能与实现也会相应调整。受 DSH 当前部分限制的影响，现阶段的实现可能尚不完善；我们会持续跟进 DSH 的更新并逐步改进。具体限制和使用注意事项请参阅下方对应章节。
