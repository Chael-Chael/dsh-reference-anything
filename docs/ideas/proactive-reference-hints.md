# 主动引用：空状态引导 + 推荐 pill（实施计划）

2026-11-14 用户选定这两个方向，要求先写实施计划。第 5 节的问题已全部由用户确认，目标版本 0.6.0。

> **当前状态（2026-11-29）**：A 空状态引导做完后已于 2026-11-18 按用户决定删除；B 推荐 pill 已实施并在 0f8b160 提交，剩验收。实际做法与下文计划有出入，以[第 7 节](#7-实施状态2026-11-29-汇总)为准。

## 1. 目标

用户不知道 `@` 能引用外部历史，也想不起来用。分两步解决：

- **A. 空状态引导**：输入框为空时，告诉用户 `@` 能引用哪些已开启的来源，让用户"知道"。
- **B. 推荐 pill**：用户输入时，在输入框上方推荐 1～2 条相关的历史会话，点一下就插入成 `@` 引用，让用户"不用想"。

两者都不改变引用的授权模型：pill 插入的结果就是一个普通的 `@` 引用，仍由用户在输入框里看见、确认、发送。

## 2. 宿主能力核实（DSH 0.2.x，`node_modules/@deepseek-ai`）

| 需要 | 宿主提供 | 结论 |
| --- | --- | --- |
| 在输入框上方渲染 | `conversation.input.dock`（list，session 级，"Full-width entries above the composer card"），GoalBar 已用 | **可用**，pill 条挂这里 |
| 在输入框内渲染 | `conversation.input.overlay`（list，session 级），commands 插件的 popupSelect 已用 | 可用，空状态提示备选位置 |
| 改输入框 placeholder | `ComposerBarOwnerProps.placeholder` 是**宿主 owner 的 prop**，插件无法注入 | **不可直接改**，见 3.1 |
| 读当前草稿 | 插件拿不到草稿 store；`InputTriggerController.track(draft, caret, guard, draftRev)` 每次草稿变化都会被调用 | 沿用 `menu-opening.ts` 的 `sessionOf` 包装做法，包装 `track` 读取草稿 |
| 程序化插入一个引用 | 无公开的 insert API；`toggleSource(source, hit)` + `pick(source, index)` 会走 source 的 onPick 和正常的插入管线 | 可行，见 3.2 |
| 搜索候选 | 网页会话：`remote.search({query, provider, limit})`；本地 Agent：现有 `createLocalAgentSource` 的候选接口 | 复用，不新增 Remote |

依赖 `sessionOf` 包装和 `toggleSource` 都属于"宿主没有正式钩子"的 shortcut，和 `official-reference-menu.ts` 一样，要在代码里标注 `// shortcut:` 和替换条件。

## 3. 设计

### 3.1 A. 空状态引导

> 2026-11-15 已实施（与下文设计的差异）：宿主输入框本身有原生 placeholder 元素 `[data-composer-placeholder]`，草稿非空时它会消失。所以提示直接跟随它的可见性，**不需要**第 1 步的草稿跟踪（留给推荐 pill）。提示接在 placeholder 文字后面，颜色取自 placeholder，宽度不够 120px 时隐藏。点击时聚焦编辑器并插入 `@`。使用计数存在浏览器 localStorage。

- **位置**（2026-11-14 用户定：输入框内）：用 `conversation.input.overlay`，在编辑区内显示一行淡色文字，视觉上接近 placeholder。如果实现时发现 overlay 无法与原生 placeholder 对齐，先报告用户，不自行改到输入框下方。**不用 DOM 改写 placeholder 属性**：宿主重渲染会覆盖，并且属于 UI 接管，增加兼容负担。
- **显示条件**：草稿为空（经 `track` 获得），`@` 菜单未打开，且以下都成立：
  - 至少加载了一个外部来源子插件（网页 AI / 本地 Agent / 网盘）；
  - 用户累计成功插入外部 `@` 引用少于 3 次（计数存在客户端设置，达到后自动不再显示）。
- **文案**：按已开启来源的设置顺序取前 2～3 个名字动态生成，例如 `输入 @ 引用 ChatGPT、Claude Code 的历史对话`。zh / en 走 `locale.ts`。
- **交互**：点击这行文字等同于在光标处输入 `@`，打开菜单（通过 `toggleSource` 或在草稿中插入 `@`，实现时选能稳定触发的一种）。

### 3.2 B. 推荐 pill

**触发**

- 草稿变化后防抖 600ms；草稿去掉空白后少于 4 个字符时不查。
- 草稿中已经有引用、`@` 菜单打开、或正在 IME 输入时不查。
- 每个会话最多同时显示 2 个 pill；用户关闭过的 id 在本会话内不再推荐。

**召回与排序（第一版不用向量）**

1. 从草稿中抽关键词：中文按 2-gram，英文按单词，去掉停用词，最多保留 8 个。
2. 并行查询已开启的来源：网页会话用 `remote.search`，本地 Agent 用现有候选搜索；每个来源 limit 5，总超时 800ms，超时的来源直接丢弃，不等待。
3. 打分 = 标题命中 × 3 + 摘要命中 × 1 + 时间衰减（3 天内 ×1.5，30 天外 ×0.5）+ 项目关联（标题或 cwd 含当前工作区名或路径，+2）。
4. 低于阈值的不显示。**宁可不推荐，也不推荐错**。阈值先定为"至少一个标题命中"，验收时再调。

只使用标题、摘要、时间、cwd 这些菜单本来就有的元数据，**不预读全文**，也不新增任何读取权限。

**渲染**

- 挂到 `conversation.input.dock`：一行小 pill，内容为 来源图标 + 标题（截断）+ 相对时间 + ×。图标复用 `provider-icons.tsx` / `agent-icons.ts`，样式遵守 `design.md`。
- 没有推荐时这一行不渲染，不占高度。

**点击插入**

- 新增一个内部 input-trigger source `reference-anything:suggestion`，它不参与正常的 `@` 菜单（候选函数只在 pill 点击时返回那一条），onPick 直接复用对应来源已有的插入 outcome（与菜单里选中该条完全一致的 chip / 序列化格式）。
- pill 点击时调用 `controller.toggleSource('reference-anything:suggestion', hit)`，`hit` 是光标处（或草稿末尾）的合成 span，然后 `controller.pick(source, 0)`。
- 插入成功后清空 pill，并给引导计数加 1。

**开关（2026-11-14 用户定：由子插件决定）**

不新增独立开关。每个来源是否参与提示文案和推荐，完全由它对应的子插件是否加载决定（客户端以 Host 返回的 `loadedSources` / `HOST_GROUPS` 为准）：子插件关闭，该来源立即不出现在提示里、不被搜索；所有外部来源子插件都关闭时，两个功能都不出现。范围因此不写死，网页 AI、本地 Agent、网盘等凡是加载了的来源都可以参与。

### 3.3 不变量检查

- 只读；pill 只是帮用户"选"，实际引用和授权仍经过 `@` 管线（`assertPluginGranted` 认的是用户插入的 `@`）。
- 每次搜索都按当前来源开关和允许目录进行，关闭来源后立即不再推荐。
- 推荐请求的关键词只发给本地 Host，不发到任何外部服务。网页 AI 的 `search` 读的是本地已同步的数据；如果某个 provider 的 search 会联网，第一版排除该 provider。

## 4. 实施步骤

| # | 步骤 | 主要文件 | 测试 |
| --- | --- | --- | --- |
| 1 | `draft-tracking.ts`：包装 `sessionOf` → `track`，向外暴露每个会话的草稿快照（可订阅）；与 `menu-opening.ts` 共用一次包装，避免两层 monkey-patch 顺序问题 | `src/client/draft-tracking.ts`, `menu-opening.ts` | `tests/client-draft-tracking.spec.ts`：草稿更新、dispose 后还原 |
| 2 | 空状态引导组件 + overlay 注册 + 文案 + 计数与开关 | `src/client/empty-hint.tsx`, `index.ts`, `locale.ts`, `styles.ts`, `wire.ts`（设置字段） | 显示条件矩阵单测；Browser Use 看位置和深浅色 |
| 3 | 推荐引擎：关键词抽取、并行召回、打分、超时（纯函数 + 注入的 remote） | `src/client/suggest.ts` | `tests/client-suggest.spec.ts`：排序、阈值、超时、来源关闭时不查 |
| 4 | 内部 suggestion source + pill 点击插入 | `src/client/suggestion-source.ts` | 单测 onPick outcome 与菜单选中一致 |
| 5 | pill 条组件 + dock 注册 + 关闭/去重 | `src/client/suggestion-bar.tsx`, `index.ts`, `styles.ts` | 组件测试 + Browser Use |
| 6 | 按 `loadedSources` 过滤提示文案和推荐来源，子插件切换后即时生效 | `index.ts`, `suggest.ts`, `empty-hint.tsx` | 单测：关闭子插件后不查询、不出现 |
| 7 | 真实环境验收：build → `agent:sync -- all` → Web 与 Desktop | — | 按[浏览器验收](../testing/npm-release-checklist.md)记录 PASS / FAIL 证据 |

步骤 1→2 可以先单独交付（空状态引导），用来验证"用户是否因此更常用 `@`"，再做 3～6。

## 5. 待用户确认

1. ~~空状态提示的位置~~：已定为输入框内（2026-11-14）。
2. ~~推荐范围~~ 与 3. ~~默认开关~~：已定为由子插件是否加载决定，不加独立开关（2026-11-14）。
4. ~~版本归属~~：进 0.6.0（2026-11-14）。

## 6. 风险

- `sessionOf` / `track` / `toggleSource` 不是宿主的稳定扩展点，DSH 升级可能会坏。缓解：功能检测失败就静默关闭功能，不影响 `@` 菜单本身；在[兼容审计](../development/tasks/native-reference-compatibility.md)里登记。
- 推荐不准反而会让用户反感。缓解：阈值从严，提供 × 和关闭开关，验收时用 10 条真实草稿测命中率。
- 输入时频繁搜索对性能的影响：用防抖、超时、只查元数据缓存控制；验收记录一次搜索的耗时。

## 7. 实施状态（2026-11-29 汇总）

汇总自 2026-11-14～11-20 的几次开发会话（「插件用途和痛点讨论」「Pill 设计方案」）。已在 0f8b160 提交。2026-11-29 按 design.md 修了悬停撑宽和键盘焦点环（见 checklist）。

### A. 空状态引导：已删除

2026-11-15 实施并在测试 Web 通过，2026-11-18 用户决定删除。原因：提示只列产品名（如"Claude Code、Gemini、Hermes"），看不出哪个是网页 AI、哪个是本地 Agent；有名字时漏掉网盘；最多 3 个名字，其他开着的来源没有提示。`empty-hint.tsx`、`hint-usage.ts`、测试与 `hint.*` 文案已移除。不要再按 3.1 节重做，除非用户重新提出。

### B. 推荐 pill：已实施，待验收

| 部分 | 实际做法 | 文件 |
| --- | --- | --- |
| 草稿跟踪 | 按计划步骤 1 | `src/client/draft-tracking.ts` |
| 召回 | 与计划不同：不按关键词并行查 `remote.search`，而是拉每类最近 100 条元数据——网页会话用共用的会话目录（`catalog`，与 @ 查询提速 P2 同一份，见 [P2 记录](../development/tasks/instant-reference-query-p2.md)），本地 Agent 用 `agentSearch` 空查询——再在客户端打分。只用标题、来源、时间，不读正文 | `src/client/index.ts`（`suggesterFor`），`src/client/suggest.ts`（`createCandidateRecall`） |
| 打分 | 2026-11-29 改：草稿与标题同一套分词（英文按完整词、2 位以上、含字母，复数折叠；中文 2-gram，含助词或两个常用字的不要，另有停用 2-gram），按整词匹配不用子串；草稿少于 2 个词不推荐；标题至少共享 2 个词，且共享词在候选集上的 IDF 之和 ≥ 2.5（候选不足 50 条按 50 算）；第二个 pill 的相关度不低于第一名一半；时间衰减只调顺序。评测集 `tests/fixtures/suggest-eval.ts`（34 条，合成标题） | `src/client/suggest.ts`（`rankSuggestions`） |
| 来源过滤 | 按计划步骤 6：只查 @ 菜单开着、且对应子插件已加载的分组，本地 Agent 再按 `enabledAgents` 过滤 | `src/client/index.ts` |
| 渲染 | `conversation.input.dock` 一行 pill：来源图标 + 标题 + ×；关闭或已插入的 key 在本页面内不再推荐 | `src/client/suggestion-bar.tsx` |
| 点击插入 | 与计划不同：没有新建 `suggestion-source.ts`。直接发出与 @ 菜单选中相同的 `slash/input-insert-reference` 事件，插入的 chip 与菜单一致（DSH 0.2.x 没有公开的插入 API，属于非稳定扩展点，见第 6 节风险） | `src/client/index.ts`（`insert`） |
| 动画 | 2026-11-18 改用 transitions.dev 的曲线：入场上移 8px + 淡入 + 2px 模糊变清晰（350ms，`cubic-bezier(.22,1,.36,1)`），同时 0.94→1 轻弹（500ms，`cubic-bezier(.34,1.36,.64,1)`）；退场 180ms，`cubic-bezier(.4,0,.2,1)`；第二个 pill 延迟 50ms；系统开启减少动态效果时不播放 | `src/client/suggestion-bar.tsx` |
| 时机（2026-11-29） | 每个按键都在本地排序（600 条标题热缓存 < 1 ms）；新 pill 等草稿停 120 ms 才出现，仍匹配的保留，不再匹配的立刻撤下；输入框挂载时预取候选；召回缓存过期后先用旧数据、后台刷新；入场动画改为 200 ms 上移淡入 + 300 ms 轻弹 | `src/client/suggestion-bar.tsx`（`SHOW_DELAY_MS`），`src/client/suggest.ts`（`createCandidateRecall.prefetch`） |
| 测试 | `tests/client-suggest.spec.ts`（14 项）；typecheck 通过；已 build 并同步到测试 Web 与 Desktop | — |

视觉方案稿在用户的 claude.ai Artifact「推荐 Pill 方案」：https://claude.ai/artifact/4Xa9N49w6ck4onFEgx1V5U（2026-11-15 更新；仓库内没有副本）。

**剩余工作**

1. Desktop 上实际看动画手感：Agent 的 Browser 面板隐藏时不画帧，只确认了动画会启动、结束态清晰、高 28px，需要用户在 Desktop 输入几个字确认。
2. 第 6 节风险里写的验收：用 10 条真实草稿测命中率，记录一次推荐搜索的耗时，必要时调阈值。
3. 第 4 节步骤 7：Web 与 Desktop 完整验收证据，写回 [checklist](../development/checklist.md)。
4. 待用户决定：是否把动画参数收进 [design.md](../../design.md) 作为共用值（见 checklist 第 2 节）。目前 pill 的数值写死在 `suggestion-bar.tsx`。
5. 在[兼容审计](../development/tasks/native-reference-compatibility.md)里登记 `sessionOf` / `track` 与 `slash/input-insert-reference` 的使用（第 6 节要求；2026-11-29 核对，审计文档里还没有这几项）。
