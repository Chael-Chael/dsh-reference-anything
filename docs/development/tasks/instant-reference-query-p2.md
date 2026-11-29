# @ 查询提速 P2：第三方复用与网页会话目录

- 用户目标与授权范围：2026-11-18 用户说「继续P2」。范围按[方案](../../ideas/instant-reference-query.md)第 4、5 节：核心通用目录接口，`defineReferenceSource.catalog`，SDK `defineReferenceGroup`，示例删掉自带 Remote，更新接入文档与 `reference-source-author` 技能；另加网页会话目录。
- 状态：代码完成，未提交。

## 改动

| 内容 | 位置 |
| --- | --- |
| 来源插件可选 `menu`（`catalog` / `search`），只给元数据、不授权；`defineReferenceSource` 由作者的 `catalog` 与 `list` 自动生成，目录上限 5000 条，超出标为不完整 | `src/reference-source.ts`（`ReferenceMenuItem`、`ReferenceMenuCatalog`、`ReferenceMenuSource`、`menuOf`） |
| 核心通用 Remote `referenceCatalog({ source })`、`referenceSearch({ source, query, limit })`，按 `source` 路由；没有 `menu` 的来源报 `SOURCE_UNKNOWN`，没有目录时返回空的不完整目录 | `src/host.ts`，`src/contract.ts`，`src/typert.ts`，`src/client/remote.ts` |
| SDK `defineReferenceGroup({ id, label, source, aliases?, icon?, appearance?, row? })`；`scopedGroupQuery`、`formatReferenceMention` 移入同一浏览器安全模块，SDK 照旧导出 | `src/client/reference-group.ts`，`src/sdk.ts` |
| 核心菜单引擎：每来源一份目录，15 s 过期先用旧的、后台刷新；完整目录按网页会话同一套标题打分本地过滤；不完整或加载失败时追加防抖搜索结果（本地命中在前、去重）。分组 `create` 的参数多了 `references` | `src/client/menu-query.ts`，`src/client/source-registry.ts`（`ReferenceGroupOptions`、`ReferenceMenuQuery`），`src/client/index.ts` |
| 网页会话目录：宿主 `catalog` 给出全部可见会话的元数据（与空查询同序、已按启用的提供方过滤）；客户端本地标题匹配，标题命中填满可见行或查询不足 2 字时直接返回，否则仍走宿主搜索（含正文）。同步结束、删除、清理时清空目录；推荐 pill 共用该目录 | `ChatHistory.catalog`（`src/sources/web-chat/index.ts`），`filterConversationCatalog`（`src/client/catalog.ts`） |
| 示例 `reference-source-notes`：删除 `contract.ts` 与自带 Remote、Typert 注册；宿主加 `catalog`，浏览器端一行 `defineReferenceGroup` | `examples/reference-source-notes/src/` |
| 接入文档、写来源技能改为新写法；技能安装命令去掉 Typert 依赖 | `docs/development/third-party-source.md`，`skills/reference-source-author/SKILL.md`，`src/source-author-skill.ts` |

不变：授权（目录与搜索只有元数据，只有用户 @ 才授权）、读取时的开关与目录检查、网页会话结果排序。自己写 `create(options)` 的旧式第三方分组继续可用。

## 验证

- `npm run check`：77 个测试文件通过（2 跳过），1270 项，build 通过。新增：
  - `store.spec.ts`：网页会话目录本地过滤与宿主标题搜索逐查询一致（含提供方前缀、短查询、需正文时的判断）；
  - `example-source.spec.ts`：示例经核心 Remote 取目录与搜索、未知来源报错；分组一次目录加载答完多次按键、不调用搜索、插入文本可解析；
  - `client-query-speed.spec.ts`：不完整目录合并搜索、目录失败回退搜索、`clear` 后重新加载、匹配文本参与打分；
  - `source-author-skill.spec.ts`：技能含 `defineReferenceGroup`，不再含 `TypertRemoteService`。
- `agent:verify` 仍因 `.claude/skills/kubai-icons/` EISDIR 无法运行，改为手动 check + `agent:sync -- all`（通过）。
- 测试 Web（3081，2026-11-18）实测网页会话分组（客户端 `totalMs`，含其他分组同时渲染）：

| 查询 | P1 | P2 |
| --- | --- | --- |
| `p`、`pd`、`pdf`、退格、`pe`（标题命中多） | 防抖约 100 ms + 宿主 39–88 ms | **55–102 ms，无防抖、无宿主请求** |
| 标题命中少于可见行（如 `cache`） | 同上 | 不变：仍防抖 + 宿主正文搜索（fetch 11–28 ms） |

## 补充：没有正文时跳过正文搜索（2026-11-18）

实测本机所有 profile 的网页会话都是默认「仅元数据」模式，正文为 0 字，宿主正文搜索必然无结果。网页会话目录增加 `bodies`（宿主是否存有任何正文，`store.revisions.size > 0`）；为 false 时，标题命中少的查询也直接用本地结果，不再请求宿主。`web-chat-providers.spec.ts` 新增一项。测试 Web 中 `cache` 由「防抖 + 宿主 search」变为 69 ms、无 `search` 请求。

正文索引（方案 P3）评估：本机正文为 0，索引无收益；按仓库 58 篇中英文档估算，二字片段索引约为正文的 1.07 倍（紧凑格式）到 2.3 倍（DSH JSON 存储），且用户可感知等待以 100 ms 防抖为主，暂不做。

## 真实宿主验收（2026-11-18）

环境：测试 Web（3081，agent-browser-test），模型 DeepSeek-V4.1-Flash · WorkBuddy。用户指定只在 Web 验证、不做 Desktop。

安装：示例复制到 `.codex-tmp/notes-plugin/`，按 `reference-source-author` 技能流程构建（宿主半 `dsh-reference-anything/*` 外置，`node_modules/dsh-reference-anything` 链接到本仓库；浏览器半按 `__ModuleLoader__` 包装），`cordis.patch.yml` 的目录改为绝对路径，`dsh plugin --profile agent-browser-test add "link:…"`。pnpm 报 peer 警告（示例要求 ≥0.6.0，本仓库仍为 0.5.2），属预期。笔记：`cache-plan.md`（含口令 PERSIMMON-42）、`weekly-todo.txt`、`ignored.json`。

| 步骤 | 结果 |
| --- | --- |
| 插件页出现 `dsh-reference-notes` 行并启用 | **PASS**（插件页首次进入一直是骨架屏，点「刷新」后出现；与本插件无关） |
| `@note:` 出现 Notes 分组，只列两篇，`ignored.json` 被扩展名设置排除 | **PASS** |
| 逐字 `c`/`a`/`c` 过滤到 `cache-plan.md` | **PASS**：每键 48–80 ms；整个过程 `referenceCatalog` 2 次，`referenceSearch` 0 次 |
| 回车插入 pill，提问口令 | **PASS**：模型 1 轮 1 步答出 PERSIMMON-42（经 @ 预览，没有调用工具） |
| 模型 `list` notes，再直接 `read` 未 @ 的 `weekly-todo.txt` | **PASS**：list 返回 2 条；read 报 `UNAUTHORIZED` |
| 插件页关闭该行 | **PASS**：`@note:` 不再出现 Notes 分组；模型再读已授权的 `cache-plan.md` 报 `NOT_FOUND`（"Unknown source notes … The plugin may be switched off"） |

测试后该插件保留在 agent-browser-test 中，处于关闭状态。

## 本地 Agent 目录按工作目录共用（2026-11-18，用户说「Yes, fix it」）

现象：新会话里本地 Agent 分组首次 `@` 0.8–1.6 s。客户端目录缓存按会话 id 分键，每个新会话都要等宿主重算一份目录。之所以按会话，是因为宿主对未导入行（`scan:`）的导入授权登记表按会话存。

改动：
- 客户端缓存键改为会话工作目录（`agentCatalogKey`，取自 DSH 会话列表；列表里还没有该会话时退回会话 id），同一工作目录的会话共用一份目录。宿主只按工作目录（及设置）划分目录，所以内容相同。
- 宿主 `ensureScannedSelection`：选中的未导入行不在当前会话登记表中时，先按当前会话重算一遍可见行（扫描有缓存），仍不在才报「选择已过期」。授权不放宽：行必须对当前会话可见。
- 测试：同工作目录会话可导入共享目录里的行；其他工作目录与伪造的 `scan:` id 仍被拒绝；缓存键在路径分隔符、末尾斜杠不同时一致，不同目录不同。

宿主分段计时（`REFERENCE_ANYTHING_PERF=1`，扫描已预热）：`agentCatalog` 计算 58 ms（scan 1 ms、importStatus 1 ms、可见性 54 ms，381 行）。先前测到的 0.8–1.6 s 并非这一步本身，更可能是首次加载与别的请求（如 DSH 会话分组 `sessionReferenceResolver` 首次 730–860 ms）及后台重扫同时进行；没有逐项确认。

测试 Web 复测（刷新页面后）：已有会话首次 `@` 131 ms（加载目录）；随后新建会话首次 `@` **29 ms**、`co` 60 ms，没有等待目录请求（15 s 过期后的后台刷新 218 ms 不阻塞菜单）。同工作目录切到另一个已有会话：`@` 28 ms、`co` 64 ms，无 `agentCatalog` 请求。

仍较慢、不属于本项：DSH 会话分组首次 730–860 ms（DSH 官方接口），本地插件列表首次 728 ms（10 s 缓存过期后重拉）。

## 扫描探测缓存落盘（2026-11-18，用户说「可以，做吧」）

原因：扫描进程里的逐文件探测缓存只在内存中，每次重启后台重扫都要把 Codex 的压缩会话全部解压一遍。实测 `~/.codex/sessions` 有 1460 个 `.zst`，其中 1379 个读不出会话，冷扫描 8.3–10.2 s。快照让首次 `@` 不用等这一步，但重扫期间持续占用 CPU 与磁盘。

改动：
- 新存储域 `reference_local_agent_probes`（表 `probes`，按扫描根存 `[路径, 文件大小与修改时间, 探测结果]`）。`src/agent-scan-snapshots.ts`。
- 协议：宿主在新扫描进程收到某个根的第一次请求时附带上次保存的行（`seed`）；扫描进程回复时，只在该根的行有变化时附带 `probes`（本次扫描看过的全部文件）。宿主按根整体覆盖保存，不再存在的文件自然被剔除。`vendor/chat-import-reader/scan-worker.mjs`，`src/local-conversation-scanner.ts`。
- 存储打不开时只少这一层，快照照常工作。`src/sources/local-agent/index.ts`。
- `REFERENCE_ANYTHING_PERF=1` 时，宿主额外记录每次真实扫描的耗时（`scan-worker <根>`）。

验证：
- 往返一致性：两个独立进程，A 冷扫描并把探测结果写成 JSON，B 读回后重扫。Codex、Claude Code、Antigravity 的结果完全一致；命中 1698 次，未命中 0 次；Codex 8.3 s → 96 ms。
- `local-conversation-scanner.spec.ts` 新增一项（真实扫描进程）：保存的行包含该文件；用改过标题的行播种新进程，结果出现改过的标题，说明没有重读；没有变化时不回写；文件改动后重新读取并覆盖。check 通过（77 文件 / 1274 项）。
- 测试 Web 重启实测（宿主计时）：

| 扫描根 | 第一次重启（表为空） | 第二次重启（读入保存的行） |
| --- | --- | --- |
| Codex（三个根） | 10.1–10.2 s | **0.65–0.68 s** |
| Claude Code 默认根 | 3.5 s | 0.65 s |
| Antigravity | 0.36 s | 0.64 s |

第二次各根都在 0.65 s 左右，主要是扫描进程启动与逐文件取大小、修改时间的开销。

存储：`reference_local_agent_probes.json` 1.2 MB。比估算的 0.5 MB 大，主要因为 Codex 默认根与设置里显式填的 `~/.codex/sessions` 是同一目录，被当作两个根各存一份（各约 290 KB），Claude Code 同理（124 KB + 87 KB）；另有 JSON 转义开销。按格式合并存储可省掉重复部分，未做。

## 未完成 / NOT_RUN

- Desktop：用户 2026-11-18 决定不做。
- 设置页「@ 来源」列表中 Notes 分组的出现与消失没有单独截图核对。
- 文件、DSH 会话两组仍每键一次 RPC。
- 目录没有做 `since` 增量；会话很多时每 15 s 后台重拉一次全量元数据（上限 5000 条）。
- 标题命中不足时仍要等防抖与宿主正文搜索，正文结果仍不是「先显示标题、再追加正文」。
