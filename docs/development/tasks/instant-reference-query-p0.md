# @ 查询提速 P0：计时与速赢

- 用户目标与授权范围：2026-11-15 用户在[方案](../../ideas/instant-reference-query.md)后说「Start P0」。范围是计时 + 不改变行为的速赢；P1（客户端目录与查询引擎）未开始。
- 状态：代码完成，未提交。
- 验收条件：check 通过；测试 Web 中能看到各分组耗时，本地 Agent 停顿后再查询不再等待重扫。

## 改动

| 内容 | 位置 |
| --- | --- |
| 客户端计时：`localStorage['reference-anything:perf']='1'` 后，每组输出 `totalMs`，三个防抖组再拆出 `debounceMs` / `fetchMs` | `src/client/query-timing.ts`，`createSearchDebounce(name)` 与 `withDisplayPolicy`（`src/client/source.ts`） |
| 宿主计时：宿主环境变量 `REFERENCE_ANYTHING_PERF=1` 时把网页会话、本地 Agent、云盘的 `computeMs` 写到宿主 stderr（P1 起；最初写 logger.info，但该级别不落盘） | `src/query-timing.ts`，三个 Remote |
| 网页会话：正文扫描只在标题命中少于可见条数（客户端传 `contentBelow`）时触发；改为每 8 ms 让出事件循环，被新按键取消后停止 | `ConversationStore.listYielding`，`src/sources/web-chat/index.ts` `search`，`contract.ts` `searchInputSchema.contentBelow` |
| `chatImportStatus`：客户端 30 s 缓存，升级/刷新时更新；与搜索并发而非串行 | `src/client/ttl-loader.ts`，`src/client/index.ts`，`createLocalAgentSource` |
| 本地 Agent：扫描缓存（30 s）与导入状态缓存（2 s）过期后先返回旧快照、后台刷新；逐行 `visible()` 改为每批 8 个并发 | `AgentScanCache(ttl, staleWhileRevalidate)`，`local-conversation-scanner.ts`，`sources/local-agent/remote.ts` |

不变：结果排序、授权、读取时的开关与目录检查；模型侧 `list` 仍用同步 `store.list`，正文扫描阈值不变。

## 验证

- `npm run check`：77 个测试文件通过（2 跳过），build 通过。新增 `tests/client-query-speed.spec.ts`（TTL、SWR、计时开关）、`store.spec.ts` 三项（`contentBelow`、分片让出、取消）、`client-source.spec.ts` 一项（状态与搜索并发）；`client-plugin-toggle`、`web-chat-providers` 按新请求形状更新。
- `npm run agent:verify -- all` **BLOCKED**：指纹步骤读取未跟踪目录 `.claude/skills/kubai-icons/` 时报 `EISDIR`（该目录在本任务前已存在，未改动）。改为手动 `git diff --check` + `npm run check` + `npm run agent:sync -- all`。
- 测试 Web（3081，2026-11-15）实测，客户端 `fetchMs`（含 RPC 与宿主计算；宿主单独计时未开启）：

| 场景 | 本地 Agent | 网页会话 |
| --- | --- | --- |
| 环境刚重启的首次查询 | 9–15 s，期间每次按键都把它取消，输入时这一组始终不出结果 | 194 ms |
| 预热后逐字输入 | 389–720 ms | 22–145 ms（另有防抖实测 113–147 ms） |
| 停顿 35 s 后再查询，修改前 | 1961 ms（导入状态缓存过期，等 2 s 超时） | — |
| 停顿 35 s 后再查询，修改后 | **14 ms** | 14 ms |

其他分组（无防抖、每键一次 RPC）：命令 72–118 ms，技能 73–152 ms，DSH 会话 145–826 ms，文件 234–574 ms，本地插件 393–660 ms。

## 未完成 / NOT_RUN

- 冷启动首次 Agent 扫描 9–15 s 未解决，需要 P1 的预热与目录。
- 本地插件、文件、DSH 会话每键一次 RPC、无缓存（400–800 ms），P0 未处理。
- 宿主 `computeMs` 未实测（同步脚本启动宿主时未设置环境变量）。
- Desktop 未验收；红/绿只对新行为做了单测，未在旧实现上回放。

## 下一步

按实测，P1 优先级调整为：本地 Agent 预热 + 目录 > 本地插件 / DSH 会话 / 文件的客户端缓存 > 网页会话目录。
