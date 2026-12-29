# @ 查询提速 P1：本地 Agent 目录、预热与列表缓存

- 用户目标与授权范围：2026-11-15 用户说「Start P1」。范围按 [P0 记录](instant-reference-query-p0.md)调整后的顺序：本地 Agent 预热 + 客户端目录，其次插件/命令/技能列表缓存。网页会话目录、第三方 SDK（P2）未做。
- 状态：代码完成，未提交。

## 根因（实测）

宿主分段计时（`REFERENCE_ANYTHING_PERF=1`）显示，冷启动慢的不是可见性检查或导入状态，而是 Codex 扫描：

| 阶段 | 耗时 |
| --- | --- |
| scan（全部格式） | 16.7–17.1 s |
| importStatus | 1.2 s |
| availability（372 条） | 20–74 ms |

逐格式：其他 Agent 都在 1 s 内，**Codex 23.5 s / 81 个会话**。`~/.codex/sessions` 有 1358 个 `.jsonl.zst`（3.6 GB），扫描 worker 不带探测缓存（`bm = null`），每次都要解压每个文件的头尾；默认根和一个自定义路径还并行扫了两遍。

## 改动

| 内容 | 位置 |
| --- | --- |
| 扫描 worker 内存探测缓存（按文件大小+mtime），同格式请求排队以复用探测；单次扫描超时 30 s → 120 s | `vendor/chat-import-reader/scan-worker.mjs`；`scan-entry.mjs` 与 `scanners.mjs` 的 `scanConversations(input, bm)`（两处同改，重新生成时由 `scan-entry.mjs` 带入）；`src/local-conversation-scanner.ts` |
| 上次扫描结果持久化到新存储域 `reference_local_agent_scans`，冷启动时作为过期快照先返回、后台重扫 | `src/agent-scan-snapshots.ts`，`AgentScanCache.seed/has`，`LocalConversationScanner.usePersistence`，`sources/local-agent/index.ts`（后台打开，不阻塞服务初始化） |
| Remote 挂载 1.5 s 后后台预热全部扫描与导入状态 | `LocalAgentRemote.warm`，`sources/local-agent/index.ts` |
| `agentCatalog`：一次给出会话范围内全部可见行（上限 2000）及匹配文本 `match`；客户端每键本地过滤，规则与宿主相同（标题/项目/路径子串） | `contract.ts`，`sources/local-agent/remote.ts`，`src/client/catalog.ts`，`src/client/index.ts` |
| 未导入行 id 由随机 UUID 改为 `scan:` + 哈希，缓存的行被选中时仍能解析；授权表上限 2000 → 5000 | `sources/local-agent/remote.ts` |
| 插件、命令、技能列表 10 s 缓存，过期先返回再刷新；本地 Agent 目录 15 s；保存设置、导入、Remote 变化时清空 | `src/client/index.ts` |
| 宿主计时改写到 stderr（DSH 的 info 日志不落盘），新增分段计时 | `src/query-timing.ts` |

不变：授权（列表与目录只给元数据，只有用户 @ 才授权）、读取时的开关与目录检查、结果排序。目录不完整（超过 2000 行）或旧宿主没有 `agentCatalog` 时回退到 P0 的逐键搜索。

## 验证

- `npm run check`：77 个测试文件通过（2 跳过），build 通过。新增：目录缓存（新鲜/过期/缺失、单个等待者取消、clear 丢弃在途加载）、本地过滤与宿主结果一致、稳定导入 id、预热、快照 seed、扫描器持久化与冷启动从快照返回；`client-plugin-toggle` 覆盖目录路径不再调用 `agentSearch`。
- `agent:verify` 仍因 `.claude/skills/kubai-icons/` EISDIR 无法运行，改为手动 diff 检查 + check + `agent:sync -- all`。
- 测试 Web（3081）实测：

| 场景 | 本地 Agent | 命令/技能/插件 |
| --- | --- | --- |
| P0：重启后首次 | 9–15 s | 110–738 ms |
| P1：重启后无快照，后台预热完成用时 | 约 13 s（Codex 三个请求合计，原 23.5 s 并行两遍） | — |
| P1：有快照的重启后，首次 `@` | **349 ms** | 30–31 ms |
| P1：之后逐字输入 | **65–92 ms**，无 RPC | 57–68 ms |

## 未完成 / NOT_RUN

- Desktop 未手动验收（已同步）。
- 文件、DSH 会话两组走 DSH 官方接口，仍每键一次 RPC（127–225 ms）。
- 网页会话仍逐键搜索（预热后 39–88 ms + 防抖）。
- 第一次安装（没有快照）后的首个 `@` 仍要等冷扫描，约 13 s。
- 快照里有本地会话的标题、项目与路径，与书签表同类，存放在 DSH 存储中。
