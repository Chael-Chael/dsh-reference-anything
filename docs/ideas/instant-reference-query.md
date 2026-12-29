# @ 查询提速：本地目录优先 + 可复用查询引擎

2026-11-15 调研稿，待用户拍板后实施。目标：输入 `@xxx` 时首帧候选几乎即时（同一帧内）出现、输入过程不闪空、不卡顿；同一套流程第三方来源可直接复用，不必自写 Remote、防抖和缓存。

第 1 节的耗时判断来自代码阅读。P0 已于 2026-11-15 实施并实测，数据与修正见[P0 任务记录](../development/tasks/instant-reference-query-p0.md)。要点：

- 最慢的是本地 Agent：环境重启后首次查询 9–15 s，预热后 0.4–0.7 s；修改前停顿后再查约 2 s（导入状态缓存 2 s 过期 + 2 s 超时）。P0 后停顿再查降到 14 ms。
- 本地 Agent 的扫描缓存其实是 30 s（`LocalConversationScanner`），下表的「2 s」是导入状态那层缓存。
- 网页会话预热后 22–145 ms，不是主要瓶颈；本地插件、文件、DSH 会话每键一次 RPC，400–800 ms，排在 P1 第二位。

P1 同日完成，见 [P1 任务记录](../development/tasks/instant-reference-query-p1.md)：冷启动慢的根因是 Codex 压缩会话没有探测缓存；本地 Agent 已改为客户端目录 + 持久化快照，重启后首次 `@` 349 ms、逐字 65–92 ms。第 3.1 节的目录形状（`items`、`complete`、`match`）已在本地 Agent 上落地，P2 把它推广为核心通用接口供第三方使用。

P2 于 2026-11-18 完成，见 [P2 任务记录](../development/tasks/instant-reference-query-p2.md)：核心通用 Remote `referenceCatalog` / `referenceSearch`，`defineReferenceSource.catalog`，SDK `defineReferenceGroup`，示例删掉自带 Remote；网页会话改为客户端目录，标题命中填满可见行时不请求宿主，否则仍走宿主正文搜索。与第 4 节的差异：catalog 不做 `since` 增量，用 15 s 过期 + 后台刷新；tier 2 只在目录不完整时追加，未改成通用 `updateMenu` 追加。

## 1. 现在的查询链路

每次按键（输入框 token 变化）：

1. `ui-input-trigger` 对所有 `@` 分组并发调 `candidates()`，各组独立 settle（`lib/client.js` 的 `fetchCandidates`）。pending 组会继续显示旧行，但 `positions()` 只算 ready 组，所以**旧行看得见、选不中**，Enter 要等该组返回。
2. 我们的分组（`src/client/source.ts`）：
   - 网页会话、本地 Agent、云盘：先 `createSearchDebounce` 等 100 ms（`SEARCH_DEBOUNCE_MS`），注释写明“不保留之前的结果”；
   - 再发一次 Remote RPC（`src/client/index.ts:443-535`）；
   - `withDisplayPolicy` 只缓存“同一 query”的结果，且 `staleWhileRevalidate` 默认关闭，第三方分组也是关闭的。
3. 宿主每次从头算：

| 来源 | 每次按键在宿主做什么 | 位置 |
| --- | --- | --- |
| 网页会话 | 复制全部会话 → 全量排序 → 标题打分；标题命中数 < `limit` 且 query ≥ 2 字符时，**同步**扫描最多 300 条会话、每条 20 万字符的正文 | `src/store/store.ts:158-191`；客户端传入的 `limit` 是 `maxCandidates`（默认 50），标题很少凑满 50，所以正文扫描几乎每次都跑，且阻塞宿主事件循环 |
| 本地 Agent | 对每个根目录 `scanDiscover`（扫描缓存 TTL 仅 2 s，停顿后再输入就重扫文件系统）→ 子串过滤 → 再查一遍导入状态 → 对最多 100 行**串行** `conversationAvailability.visible()`（每行 `stat` 依赖文件） | `src/sources/local-agent/remote.ts:95-170`，`src/agent-scan-cache.ts`，`src/conversation-availability.ts:16` |
| 本地 Agent（客户端） | 搜索返回后**再串行**一次 `chatImportStatus` RPC，每次按键都发 | `src/client/source.ts:570` |
| 云盘 | `pickerList`，有 `listTtlMs` 缓存，未命中走 OpenList 网络 | `src/sources/cloud-drive/index.ts:413` |
| 推荐 pill | 另一条路径：`search('')`、`agentSearch('')` 各取 100 条 | `src/client/index.ts:665-690` |

另外：

- 本地 Agent 的未导入行 id 是 `scan:${randomUUID()}`，每次搜索都变，结果无法跨查询缓存或做增量。
- 两个来源的匹配规则不一致：网页会话用 `search.ts` 的分级打分（含子序列），本地 Agent 用 `includes`。
- 第三方分组（`examples/reference-source-notes/src/client.ts`）要自己挂 Remote、Typert 包、自己处理防抖和缓存；SDK 没有导出 `createSearchDebounce`，也没有缓存工具。

结论：慢的根源不是某一处实现，而是**“每次按键 = 一次跨进程往返 + 宿主重新计算/扫描”**这个模型本身。100 ms 防抖是在为这个模型止损，同时也给每次按键加了固定 100 ms。

## 2. 目标与预算

| 指标 | 目标 |
| --- | --- |
| 按键到本组首帧候选（标题匹配） | ≤ 16 ms，不经过网络，不防抖 |
| 二级结果（正文命中、云盘远端搜索）到达 | p95 ≤ 300 ms，追加在已有行下方，不打乱已显示的前几行 |
| 宿主单次查询占用事件循环 | ≤ 16 ms 一段，长任务分片让出 |
| 输入过程中 | 不闪空、不出现骨架行（已有目录时），旧行始终可选 |

## 3. 方案：目录（catalog）在客户端，查询在本地

把“查询”拆成两层：

```
          打开菜单 / 聚焦输入框（预热）
                    │
   ┌────────────────▼─────────────────┐
   │ 客户端 QueryEngine（每个来源一份）   │
   │  catalog: 元数据快照 + revision     │◄── 宿主 catalog(since) 增量
   │  tier 1: 本地打分（search.ts）同步返回│
   │  tier 2: 远端补充（防抖 + 可取消）    │──► 宿主 search(query)
   └────────────────┬─────────────────┘
                    ▼ candidates() 立即 resolve；tier 2 用 updateMenu 追加
              ui-input-trigger 菜单
```

### 3.1 Catalog（元数据目录）

- 内容只有菜单本来就显示的元数据：`id`、`title`、`updatedAt`、`subtitle`（提供方/路径）、可选 `keywords`。不含正文，**不授权**，与现在 `list` 的约定一致。
- 宿主接口：`catalog({ source, since?, scope })` → `{ revision, complete, items | changes }`。
  - `complete: true` 表示目录覆盖全部条目（网页会话、本地 Agent、插件列表），tier 1 就是完整答案；
  - `complete: false` 表示只是一部分（云盘），tier 2 必须跑。
- 本地 Agent 的目录按会话的工作目录分键（`scope` 已有 workspace/全部 两种策略），未导入行改为**稳定 id**（例如对 `format + sourcePath + sessionId` 做哈希），`scannedTargets` 授权校验改按稳定 id。
- 失效：来源关闭 / Remote 卸载时清空；设置变化（启用的 provider、agent、挂载）时重新拉。读取时宿主仍按现有规则重查开关与目录，不放宽任何授权。
- 内存上限：每来源默认 5000 条，超过的标为 `complete: false`。

### 3.2 宿主侧把“扫描”移出按键路径

- 网页会话：会话表已在内存，按 `updatedAt` 维护有序索引（写入时更新），`catalog` 直接给出；正文搜索只在 tier 2 触发，阈值改为“标题命中少于**可见条数**（默认 6）”而不是 50，并分片执行（每段 ~8 ms 后 `setImmediate`），响应 `signal`。后续可在同步写入块时顺带建 n-gram 索引（P3，可选）。
- 本地 Agent：扫描结果改为 stale-while-revalidate——先返回上次快照，后台重扫，变化时 revision+1 推给客户端；`visible()` 改为并发（限 8）并只对进入目录的行做一次；`chatImportStatus` 在客户端缓存，仅在升级/设置变化后刷新，且与搜索并发而非串行。
- 云盘：目录 = 已浏览/已缓存的条目；远端搜索只在 tier 2。

### 3.3 客户端 QueryEngine

- `candidates()` 同步计算 tier 1 并立即 resolve，不再防抖；同一组也就不会处于 pending，旧行一直可选。
- 前缀细化：`ab` → `abc` 只在上一次结果集里再筛（目录完整时）。
- tier 2：防抖 100 ms + `AbortSignal`，结果经现有 `updateMenu`（`menu-update.ts`）追加到本组末尾，去重；前 `limit` 行位置不变，避免“刚要按 Enter 行跳了”。
- 打分统一用 `src/search.ts`（网页会话、本地 Agent、第三方一致）。
- 推荐 pill（`createCandidateRecall`）直接读同一份目录，不再单独发 `search('')`。
- 预热：输入框首次聚焦或输入 `@` 时拉目录；启动时不拉，避免拖慢启动。

## 4. 第三方复用

现在第三方要写：宿主 `TypertRemoteService` + 调用描述 + 浏览器端 `$mount` + `referenceSources.register` + 自己的 `candidates/onPick/codec`。改为：

**宿主端零新增**：核心 Remote 提供通用的 `referenceCatalog` / `referenceSearch`，按 `source` 路由到已注册的 `ReferenceSourcePlugin`。来源插件可选实现：

```ts
defineReferenceSource({
  source: 'notes',
  list,                       // 已有：元数据搜索，作为 tier 2
  load,
  catalog?: async (since, signal) => ({ revision, complete: true, items }), // 新增，可选
})
```

没有 `catalog` 的来源退化为“只有 tier 2”，即现在的行为，但由核心统一做防抖、取消、缓存与追加。

**浏览器端一行注册**（SDK 新增 `defineReferenceGroup`）：

```ts
ctx.referenceSources.register(defineReferenceGroup({
  id: 'notes', label: 'Notes', source: 'notes', aliases: ['note'],
  icon: 'file', appearance: 'file',          // 插入外观仍限 file/folder/session
}))
```

核心用 QueryEngine 生成 `InputTriggerSource`，插入文本用 `formatReferenceMention`，用户的顺序、条数、快捷词照常套用。需要自定义行（图标、描述、动作行）时可传 `row(item)` / `onPick`，或继续用现有的 `create(options)` 低层接口（保留兼容）。

内置的网页会话、本地 Agent、云盘、插件列表也迁到同一引擎，保证第三方和内置走同一条路径、同一套测试。

## 5. 分阶段

| 阶段 | 内容 | 风险 |
| --- | --- | --- |
| P0 计时 + 速赢 | 按来源记录 防抖 / RPC / 宿主计算 / 渲染 四段耗时（调试开关）；`chatImportStatus` 缓存且并发；正文扫描阈值改为可见条数并分片；Agent 扫描 stale-while-revalidate；`visible()` 并发；分组默认开启 stale-while-revalidate | 低，行为不变 |
| P1 目录 + 引擎 | 网页会话、本地 Agent 的 `catalog`；客户端 QueryEngine（tier 1 同步、tier 2 追加）；Agent 稳定 id；推荐 pill 共用目录 | 中：授权 id 变更、目录失效时机 |
| P2 第三方复用 | 核心通用 Remote；`defineReferenceSource.catalog`；SDK `defineReferenceGroup`；`examples/reference-source-notes` 删掉自带 Remote；更新[接入文档](../development/third-party-source.md)与 `reference-source-author` 技能 | 中：SDK 兼容 |
| P3 可选 | 同步时建正文 n-gram 索引；云盘目录预取 | 存储体积 |

## 6. 验收

- 单元：QueryEngine 前缀细化、tier 2 追加不重排、取消；目录失效（来源关闭、设置变化）；Agent 稳定 id 下的授权校验；宿主分片不阻塞（模拟 300 条大正文）。
- 性能：固定测试工作区与数据量（如 2000 条网页会话、500 条 Agent 会话），记录 P0 前后四段耗时 p50/p95；按 L-006 分别记录宿主查询、客户端投影与浏览器停顿。
- 真实 Web/Desktop：连续快速输入、退格、切换前缀、来源开关往返；关闭来源后旧目录不可再显示，旧引用读取仍按原规则失败。

## 7. 待确认

1. 是否接受本地 Agent 未导入行 id 改为稳定哈希（影响已插入但未发送的草稿中的 `scan:` 引用，需一次性兼容）。
2. tier 2 结果“只追加不重排”是否符合预期（代价：更好的正文命中可能排在较弱的标题命中之后）。
3. 先做 P0 拿到实测数据再定 P1，还是 P0+P1 一起推进。
