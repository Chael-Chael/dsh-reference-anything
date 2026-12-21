# N1 一致性机制（实验版）

2026-12-20 开工，分支 `n1/handoff-eval`。设计依据：`E:\N1\06_结项任务\04_方案\N1_最终方案_协作稿.md` 第 3、4 节；实验工程：`E:\N1\06_结项任务\05_实验\N1_实验实施.md` 第 3 节。本文是实现规格，子 Agent 按批次实施，主会话审核。

## 目标

被 `@` 的来源会话在引用之后发生变化时，插件让读者（引用方）以最少的字节、在正确的时机用上新值。这一版先专门服务实验：所有新行为都挂在 `coherence` 配置下，`mode: off` 时插件行为与改动前一致（只有“引用移到问题前面”和三段式预览例外，它们是无条件的新行为）。

## 硬性约束

- **不做任何词表、关键词、IDF 或语义打分。** 相关性只用结构字段、指纹、读集合、读者自己写出的 `[代号#n]` 声明。已有的 `src/client/suggest.ts` 不碰。
- 本地 @ 引用只读；每次读取都检查来源开关与允许目录（沿用 `check()`）；关闭来源后不再读取、不再推送；不放宽 DSH 沙箱。
- 来源原文永远不进系统提示；推送给读者的原文作为不可信内容，保留 `REFERENCE_NOTICE` 与防标签闭合转义。
- **指纹不出现在模型可见的任何文本里**，只放在消息元数据（`source`）里。模型可见的版本号只用小整数“第 n 版”，由账本按观察顺序为每个来源编号，可从日志重算；系统段落不写版本号。
- 确定性：同一输入渲染出逐字节相同的文本。不放时间戳、随机数；字段顺序固定。
- 不新增运行时依赖。保留已有未提交改动；只改本任务范围内的文件。
- 不提交、不打标签、不推送（主会话问过用户后再做）。

## 模块（`src/coherence/`）

| 文件 | 职责 |
|---|---|
| `config.ts` | `coherence` 配置的类型与 schemastery schema、默认值 |
| `address.ts` | 消息规范化（折叠空白、去首尾空白）、逐条指纹（复用 `reference-source.ts` 的 `fingerprint()`）、版本 = 指纹序列再取指纹；两个指纹序列的逐条比较（按编号对齐，报告改动/新增/删除） |
| `ledger.ts` | 读集合账本：每个读者读了哪个来源、哪一版、哪些条目（编号 + 指纹 + 可选字符范围）、经由 preview/read/search；来源代号（A、B、C…按读者首次引用顺序分配）；每个来源的小整数版本号；读者的依赖声明；已推送记录。全部从读者会话日志重建，不另存权威状态（可以有内存缓存） |
| `watch.ts` | 变化检测：每步开始前对已读来源调用其 `check` 与轻量版本探测（本地文件看 mtime + size，没变不重读）；判断来源这一轮是否结束 |
| `relevance.ts` | 三层判断中的前两层：结构（是否真人消息、指纹是否真的变、是否落在读集合或字符范围内）+ 依赖声明解析（只认 `[代号#n]`，可多个，如 `[A#7][B#2]`）；防刷屏、防回声 |
| `render.ts` | 纯函数渲染：状态行、按记录的 unified diff（按词与整句取字节更短者）、600 字节上限与 `diff` 调用回退；`reference` 的 status/diff 与批次 3 的推送共用 |
| `state.ts` | I/O 辅助：从读者会话重建账本（把 `tool/result` 的 `meta` 并回消息）、经插件取来源当前全部记录、与读者所读逐条比较（`reportOf`）、diff 分页、工具结果元数据；批次 3 的 `watch.ts`/`deliver.ts` 复用 |
| `deliver.ts` | 系统段落 `reference-anything:coherence`（order 111）；pre-step 提前推送；`agent/turn-stopping` 核对与 `agent.steer()` 打回；下一轮补更正；五类推送的渲染 |
| `provenance.ts` | 出处标签与派生关系、嵌套来源展开、越权段落替换 |
| `compaction.ts`（在 `src/`）+ `rebase.ts` + `carry.ts` | 压缩即 rebase：`compaction.ts` 继承 `BasicCompactionEngine`，只重写 `summarize()`；有效视图、清单、账本带入的逻辑在 `rebase.ts`（不 import 宿主引擎，可单测），带入格式在 `carry.ts` |
| `preview.ts`（在 `src/`） | 三段式按块对齐预览（目录、真人原话、最新块），`defineReferenceSource` 的 `preview` 用它 |

另加：DSH 会话来源（只读来源插件，读 profile 的 sessions 目录，保留消息元数据）。

## 配置

```ts
coherence: {
  mode: 'off' | 'notice' | 'diff' | 'verify' | 'diff+verify'   // 默认 'off'
  relevance: 'read-set' | 'declared'   // 默认 'declared'
  readRule: boolean                    // 系统段落写“同一条以最后出现的版本为准”，默认 true
  provenance: boolean                  // 默认 false
  pinnedReads: boolean                 // 默认 false（false 时保持旧的 REVISION_CHANGED 行为）
  fork: 'off' | 'reader'               // 默认 'off'
}
```

各档位含义：
- `notice`：只推一行状态 + 一条可照抄的 `reference diff` 调用，不附正文。
- `diff`：变化一到（满足提前推送条件或交答案前）就推状态 + unified diff。
- `verify`：只在 turn-stopping 核对，不提前推送；核对失败时 steer 打回并附 diff。
- `diff+verify`：两类提前推送 + 交答案前核对（协作稿 3.5 节的完整做法）。
- `fork: 'reader'`：推送文本末尾要求读者用 fork 子 Agent 处理这次更正，并把 diff 原样写进委派任务（子 Agent 看不到本轮进行中的内容）。

## 推送格式

一条推送 = 状态行 + 可选正文，纯文本，不用 JSON。示例：

```text
引用状态：A（claude-code 会话 7f2c）你读的是第 1 版，现在是第 2 版。你读过的内容中有 1 条变化。

--- A 第 1 版 · 第 7 条（用户）
+++ A 第 2 版 · 第 7 条（用户）
- 预算上限：5 万
+ 预算上限：8 万
```

规则：
- diff 正文在“按词 diff，两侧各留 2 个词”和“整句新旧两行”之间取字节更短者；按消息对齐，不按行。
- 整条推送不超过 600 字节时附 diff，否则只附一条可照抄的 `reference` 调用（`op: "diff"`）。
- 五类变化：
  1. 来源中新的/被改写的真人消息 → 推原话；粘贴的大段内容（>600 字节的部分）换成一行指针。
  2. 读者读过的条目被改 → unified diff，旧值标“已作废”。
  3. 来源结论改变（长推理后）→ 状态 + 来源最近一层压缩摘要；摘要早于改动时附最后一条助手正文末尾，≤600 字节。
  4. 新增助手输出/工具输出 → 只更新系统段落的状态行，不推正文。
  5. 无关变化 → 0 字节。
- 每个读者每步最多一条推送（同一来源的多次变化合并）；每轮最多 steer 一次。
- 来源这一轮未结束时不推送，真人消息除外。
- 防回声：插件推给读者的消息、读者对更正的回应，不算作读者自身的变化，不再向读者的下游或来源推回。

## 系统段落

`reference-anything:coherence`，order 111。只写：本任务引用了哪些来源（代号 + 标题）、哪些来源收到了更正、读取规则（`readRule` 时：同一条以最后出现的版本为准，标为作废的值不再有效）、依赖声明要求（`relevance: declared` 时：用到引用内容时标出 `[代号#n]`）。不写版本号、不写原文。文本只在出现相关变化时改变。`mode: off` 时不注册该段落。

## 时机

- **提前推送**（`diff` / `diff+verify`）：只有两类——来源中新的/被改写的真人消息；读者已声明依赖（或 `read-set` 时读过）的条目被改。在读者下一次 pre-step 追加。
- **交答案前核对**（`verify` / `diff+verify`）：`agent/turn-stopping` 时比对读者依赖的条目与来源当前版本。依赖条目变了 → steer 打回并附 diff；读者没有任何声明但读过的内容变了 → 保守打回一次，并说明不影响结论时可原样作答；都没变 → 什么都不做。
- **下一轮补更正**：读者已答完、来源才变 → 读者下一轮开始时的 pre-step 补一条。

## 引用位置与预览

- `reference-prestep.ts` 拼接顺序改为 `[contextFor(plan), plan.parsed.message]`：引用在用户问题之前。
- 三段式预览：目录（每条一行：编号、角色、前若干字符）+ 全部用户原话 + 最新内容；注明“第 x 到 y 条，共 N 条”。从第 1 条起每 K 条对齐成一块，预算只决定放几块，不改块内内容。来源有压缩摘要时先给最新一层摘要。
- 窄读：`reference` 工具说明写清“先 search 再 read”；`read` 支持 `role: "user"` 过滤；工具输出只回状态、开头和结尾。

## 账本的数据来源

- pre-step 注入消息的 `source` 元数据扩展为：来源代号、小整数版本、逐条指纹、编号范围、可选字符范围。
- `reference` 工具的结果元数据同样带版本号和返回的编号。
- 账本只从读者会话日志（`agent.session` 的消息与其 `source` 元数据）重建，做法参照 `src/index.ts` 中从日志恢复授权的代码。

## 批次

| 批次 | 内容 | 状态 |
|---|---|---|
| 1 基础 | `config.ts`、`address.ts`、`ledger.ts`；pre-step 元数据扩展与代号分配；引用移到问题前；对应测试 | 完成待审 |
| 2 工具 | `reference` 的 `status`/`diff` 操作、窄读、参数容错、钉住版本读取（`pinnedReads`） | 完成待审 |
| 3 送达 | `watch.ts`、`relevance.ts`、`deliver.ts`；系统段落、提前推送、turn-stopping 核对、下一轮补更正、五类渲染、`fork: reader` | 完成待审 |
| 4 网状 | `provenance.ts`；DSH 会话来源 | 完成待审 |
| 5 压缩与预览 | `compaction.ts`；三段式按块对齐预览 | 完成待审 |
| 6a 实验工程（核心） | `eval/handoff/`：用例配方、造数据、闭卷过滤、档位、运行器、判分、汇总、离线计算、README | 完成待审 |
| 6b 实验工程（消息条件与网状） | 发消息条件（子 Agent 树）、读者 1/3/10 扇出、多跳链、swarm 场景、两个 Fork 条件的真实实现 | 完成待审 |
| 6c 审核修正与补场景 | 全档位恢复授权、预览标“进行中”、无权套娃只推状态、Fork-Source 措辞、07/09 场景与 Signal+Ask | 部分完成（用户中途停止，主会话收尾） |

每批完成条件：`npm run check` 全绿；新增逻辑有测试（推送文本用快照）；在本文“实施记录”追加一段：改了什么、测试结果、未做或待核的点。

## 待核（实施中顺带确认，结论写进实施记录）

- pre-step 在没有新用户消息时能否追加更正消息。
- `agent/turn-stopping` 中 `agent.steer()` 后能否再跑一步，steer 消息如何出现在日志里。
- ~~`BasicCompactionEngine` 在插件里如何引用和注册，返回不带 `llmStreamCall` 的 `SummaryResult` 是否被重放接受。~~ 已核，见批次 5。
- DSH 会话文件的格式与元数据；`session/event` 能否订阅所有会话。
- fork 出的子 Agent 能否继承引用授权。

## 实施记录

（每批完成后追加）

### 批次 1（2026-12-20）

改动：
- 新增 `src/coherence/config.ts`（配置类型、schema、默认值、`resolveCoherence`）、`address.ts`（`normalize`、`itemFingerprints`、`versionOf`、`compare`）、`ledger.ts`（`rebuildLedger`、`allocateAliases`、`versionOfRead`、`parseCitations`、推送记录类型）。
- `src/reference-prestep.ts`：Config 增加可选 `coherence`；recall 消息的 `source.references[]` 在原字段之外增加 `alias`、`version`、`versionFp`、`firstN`、`lastN`、`items[{n, fp, start?, end?}]`（被截断的条目带字符范围）；拼接顺序改为 `[contextFor(plan), plan.parsed.message]`；`mode` 非 `off` 时模型可见 JSON 的每个来源条目多一个 `alias`（指纹、版本不进文本）。
- 测试：新增 `tests/coherence-{address,ledger,prestep}.spec.ts`；原有断言引用/用户顺序的 `reference-prestep`、`local-reference`、`web-chat-document` 测试改为新顺序。

设计：
- 代号：按读者日志中来源首次出现顺序 A、B…Z、AA…；已有来源保持代号，同一批新来源顺延；键为提及的 `(source, id)`。
- 版本：每个来源一个版本序列。一次读取的记录若与该来源最新版本里同编号（同字符范围）记录的指纹不同，则版本 +1；否则并入最新版本。第一次读取为 1。没读到任何条目的读取不带版本。回放时由指纹重算，不信任元数据里写的 `version`。
- 账本：`rebuildLedger(messages)` 只看消息的 `source` 元数据（`recall`/`read`/`search` 三种 form 的 `references`）、助手文本里的 `[代号#n]`（排除 ``` 与 ~~~ 围栏）、`form: 'coherence'` 的推送；预览中用 `agent.session.deriveMessages()` 重放，不可用时当作空账本。
- `mode: off` 时模型可见文本与改动前一致（除引用移到问题前）；元数据始终写入。

测试结果：`npm run check` 通过（typecheck、80 个文件 1300 个用例、build）。

未做/待核：
- `read`/`search` 工具结果尚未写元数据（批次 2）；账本已识别这两种 form。
- 待核项均未涉及，未确认。
- 引用移到问题前后，循环的 inbox 按消息 id 认领，未见异常；`agent` 的 model-switch 通知仍追加在末尾。真实宿主下的顺序表现需 Web 验收时看。

### 批次 2（2026-12-20）

改动：
- 新增 `src/coherence/render.ts`（状态行、`renderRecordDiff`/`renderDiff`、`renderPush`、`diffCall`、`frameText`/`escapeTags`）、`src/coherence/state.ts`（见模块表）。
- `ledger.ts`：`LedgerMessage.meta`；`form` 增 `status`/`diff`；`FullObservation`（`versionFp` + 全部记录指纹 + 读者持有的片段当前指纹）；`VersionEntry.fullFp`；新增 `versionOfFull`、`latestReads`；`versionOfRead` 带 `pinned`。
- `reference-source.ts`：`ReferenceCall.pinned`；`ReferenceRecords` 与插件可选方法 `records()`（`defineReferenceSource` 用 `load()` 实现）；`ReferenceDoc.pendingFrom`、`ReferenceDocChild.toolOutput`；`read` 支持 `role`、钉住续读、工具输出头尾；`ReferenceTextResult.pinned`、`ReferenceTextItem.state`（`'进行中'`）；导出 `tokenPosition`、`EXCERPT_CONTEXT`。
- `tool.ts`：op 增 `status`/`diff`；参数容错 `readCall`；错误附 `Correct call`；`presentationMeta` 写账本记录；`Config.coherence`（只用 `pinnedReads`）。`reference-prestep.ts` 的账本改用 `sessionLedger`（并入工具结果 meta）。`local-agent/reference.ts` 的 `tools` 子流标 `toolOutput`。
- 测试：`coherence-render.spec.ts`（20）、`coherence-tool.spec.ts`（34）、`coherence-local.spec.ts`（7，真实 Codex 日志）、`coherence-ledger.spec.ts` 增 8、`coherence-prestep.spec.ts` 增 1。

设计决定：
- **工具结果元数据放在哪**：消息的 `source` 对工具结果是固定的 `{kind:'tool', callId}`，放不了东西。DSH 在 `tool/result` 会话事件上有 `meta`（来自 `output.presentationMeta`，随日志持久化）。工具把 `{source:{kind:'reference-anything', form, version:1, references}}` 写进该 `meta`；`ledgerMessages(session)` 用 `session.snapshotEvents()`（`src/index.ts` 恢复授权已在用，类型上标了弃用）按消息 id 把 `meta` 并回 `deriveMessages()` 的工具消息，`rebuildLedger` 读 `meta.source`。read/search 的记录只由结果本身推出（条目指纹、片段范围从 `next` 令牌反推位置），不在结果值里加字段，因此模型可见的结果与此前一致；status/diff 的 `coherence` 字段只进 `meta`，渲染时丢弃。元数据没有写 `alias`/`version`（`presentationMeta` 拿不到会话；回放本来就重算，不信任元数据里的值）。
- **全源版本怎么算**：`state.everyRecord` 先 `plugin.check()`，再用插件的 `records()`，没有就翻页读完（遇 `REVISION_CHANGED` 重来，最多 2 次）。逐条指纹 → `versionFp`。账本里：已有相同 `fullFp` 的版本就用它；否则最新版本还没有 `fullFp` 且它所含的记录与整个来源不矛盾，就把这个 `fullFp` 记到最新版本上；否则新版本。没有全源观察时仍用批次 1 的读取规则。结果：读者没读过的记录变了不会产生新版本；读者读过的记录没变但来源别处又变了，会出现「第 1 版→第 2 版，0 条变化」。
- **read 的 `role`**：编号不变；令牌带 `f`，续页不必重复；与令牌不同则 INVALID_ARGS；宿主对不自己翻页的插件再过滤一遍。
- **工具输出头尾**：`toolOutput` 子流中，`[...] ` 状态标签之后正文超过 800 字符时只返回开头 400、结尾 400 与 `[… omitted N chars; …]`；从 search 命中（偏移 > 0）开始读则给原文。子流的读取不进账本。
- **钉住读取**：续页令牌（仅 `pinnedReads` 时）带 `pin=[t, 前 t-1 条摘要, 第 t 条摘要, 第 t 条长度]`；`REVISION_CHANGED` 时若当前内容的前 t-1 条未变、第 t 条只在末尾变长，就重建旧版本继续读，最后一页的 `notice` 加「此后来源有 k 条变化，可用 reference diff 查看」，结果带 `pinned: true`，账本把这些记录并入它们被读时的版本。重建不了（前面的记录被改写、变短）就保持原 REVISION_CHANGED。search 的续位不钉住。本地会话日志经解析器时，最后一条助手消息会在日志追加时变长（同一轮的碎片被合并），所以只做「前缀」不够，要做「前缀 + 末条增长」，已用真实 Codex 日志验证两种追加（新用户轮、末条助手变长）。
- **进行中的一轮**：Codex/Claude Code 经 `vendor/chat-import-reader`（上游同步的 14K 行 `.mjs`，不应改）解析，输出只有消息与工具记录，没有「本轮是否结束」；Codex 的 `task_complete`、Claude Code 的 `stop_reason` 在解析器里被丢掉。**待核，未实现检测**：已留好接口（`ReferenceDoc.pendingFrom`，钉住读取时给该轮记录标 `state: '进行中'`，status 说明「来源最新一轮仍在进行中」），本地来源暂不设置；要做需要在 TS 侧另读文件尾，留给批次 3 的 `watch.ts`。
- 参数容错：顶层的 `next`/`query`/`limit`/`role`/`n` 等挪进 `args`（`args` 里已有则以 `args` 为准）；`args` 为 JSON 字符串时解析（schema 为 `oneOf [object, string]`）。DSH 在进入 `execute` 之前就按 schema 拒绝类型错误（`limit` 给字符串、`op` 不在枚举内、缺 `source`），那几类错误文本不是我们的，无法附调用；其余（未知字段、`role` 非法、`n` 非法、缺 `id`、状态/diff 不收的字段、args 解析失败）都附一条可照抄的 `Correct call: {...}`，测试里照抄后能跑通。
- status/diff 不要求 `coherence.mode` 非 off；`pinnedReads` 要在 `reference-tool` 插件的配置里设（`reference-prestep` 的 `coherence` 配置是另一份），两处需一致。

说明字节数（`reference` 的 description / 整个 schema JSON）：改动前 702 / 1441；改动后 783 / 1597（+81 / +156；`tests/coherence-tool.spec.ts` 守住 ≤800 / ≤1600）。

测试结果：`npm run check` 通过（typecheck、83 个文件 1370 个用例、build）。

待核/未做：
- 进行中检测（见上）。
- `snapshotEvents()` 被标为弃用；与 `src/index.ts` 一致，若 DSH 提供替代读取方式需统一替换（`state.ts` 一处）。
- 压缩后旧的读取结果不在 `deriveMessages()` 里：账本照旧重建（只看现存消息），diff 里旧值显示「旧值已不在本会话中」。批次 5 的压缩需要决定是否保留读集合。
- 搜索命中的旧值靠命中顺序与元数据条目对齐（数量不等时放弃），较脆；批次 3 若要在推送里用搜索片段的旧值，需再核。
- 未用真实宿主验证 `presentationMeta` 经 `meta` 持久化到会话文件；测试用假会话按 DSH 的 `tool/result` 事件形状拼装。

### 批次 3（2026-12-20）

改动文件：
- 新增 `src/coherence/{watch,relevance,deliver}.ts`、`src/sources/local-agent/progress.ts`；测试 `tests/coherence-{watch,relevance,deliver,integration}.spec.ts` 与桩 `tests/coherence-harness.ts`。
- 修改 `src/index.ts`（`coherence` 配置）、`src/tool.ts`、`src/reference-prestep.ts`、`src/reference-source.ts`（`probe`、`ReferenceDocItem.human`）、`src/local-reference.ts`、`src/sources/local-agent/reference.ts`、`src/coherence/{ledger,state,render}.ts`、`vendor/chat-import-reader/{conversation-content,parsers}.mjs`（批次 4 已撤销）。

A 修正：
- 单一配置：`coherence` 现在只在 `references` 注册表插件（`src/index.ts`）配置，`ctx.references.coherence` 供 prestep、delivery、tool 共用；prestep 与 tool 插件不再有 `coherence` 字段。profile 里写在 `- id: references` 的 `config.coherence` 下。
- `mode: off`：`reference` 的 description 与参数是改动前字节级原样（`PRE_N1_DESCRIPTION/PARAMETERS`，702 / 1441 字节，测试逐字比对 `1bece38` 文本），op 仅 list/search/read，status/diff 被拒。窄读（role 过滤、工具头尾、容错参数）始终开启，不受 mode 影响，实验的 Base 条件含这些。
- 状态行无标签时用“，”分隔（“B，你读的是…”）。

B watch：`Watcher` 每步对账本内来源先 `check` + 授权，再 `plugin.probe`（本地 JSONL 为 mtime:size），相同则复用内存缓存（≤16 个对象，按 (source,id)），否则整读；记录指纹按 records 对象缓存，不重复哈希。授权只认 grant，不走 `ungated`（会扫目录）。续接会话进程重启后 grant 丢失，从日志里自己写的 recall 消息恢复。进行中检测：`progress.ts` 只读文件尾（64KB 起，最大 4MB），按字段名判断——Codex：`event_msg.payload.type` 取最后一个 `task_started`（进行中）/`task_complete`/`turn_aborted`（结束）；Claude Code：最新的非 sidechain、非 isMeta 的 `user`/`assistant` 条目，user 视为进行中，assistant 的 `message.stop_reason` 为 `tool_use`/空视为进行中；30 分钟无写入视为已结束。结果经 `ReferenceDoc.pendingFrom`（最后一条真人消息起）进入 status/状态行。
真人消息：（批次 4 已更正，见批次 4：vendor 补丁已撤销，`human` 改由 `sources/local-agent/human.ts` 读文件结构得到，没有标志的适配器不算真人。）原做法：适配器在 `structuredContent` 里按 `source.kind === 'user'` 输出 `human`，其他回退 `role === 'user'`。

C relevance：`classify` 只用结构字段（`human`、编号是否超过读者已知的 `tail`、指纹是否变、来源是否进行中、读者自己的 `[A#n]`）。账本新增 `tail`（预览的总条数/全源观察的最大编号），超过 tail 的新记录才算“新”；同时 ledger 的版本规则改为：全源观察出现超过版本 tail 的编号即开新版本。`atBoundary`：declared 下引用过才算依赖；未声明走保守分支。防刷屏：每步最多一条推送（同来源合并），每轮最多 steer 一次；同一 versionFp 的“指针式”推送不重复。防回声：只比较来源，推送消息本身是 `form: 'coherence'`，账本把它当作读者已读到新值；不向来源回推。

D deliver：
- 系统段落按 agent 区分：`systemPrompt.section` 的 `text` 可以是函数，入参 `AssembleContext.agent`（dsh-agent 在 `runtime-types.d.ts` 里扩展），所以注册一次全局段落、文本按读者账本生成；`interpolate:false`，标题过滤标记字符；`mode:off` 不注册。
- 提前推送在 `agent/pre-step`（prepend，包裹 prestep 的展开）。中途只推真人新消息与被依赖的编辑；回合开头额外推已结束回合的结论（压缩摘要，摘要不新于变化时附最后助手回复末尾 ≤600 字节）。来源仍在运行的助手输出只在系统段落里记一句。真人消息 >600 字节截断并指向 `reference read`。推送总长超 600 字节则只给一条可抄的 diff 调用。`notice` 只给状态行 + 可抄调用。`fork:'reader'` 追加固定指令。
- turn-stopping 核对：`agent.steer(createUserMessage(...))`，每轮一次；依赖条被改/有真人新消息 → `DEPENDED_HEAD` + diff；没有任何声明但读过的内容变了 → `CONSERVATIVE_HEAD`（不影响结论可原样作答）；来源仍在运行不 steer。
- 元数据 `{kind:'reference-anything', form:'coherence', via, references:[{alias,source,id,label,fromVersion,toVersion,ns,versionFp,shown,items,full}]}`；账本把 `coherence` 当作读取，读者版本推进到 toVersion。

待核结论：
- pre-step 无新用户消息能否追加消息：能。`agent/pre-step` 的 decision 是返回的 `messages` 列表，循环把它整批 `append` 为 `user/message`（`dsh-agent-loop` 的 `step()`）；第 2+ 步 claimed 为空时返回非空列表同样被写入。测试用桩 + 真实宿主冒烟（回合第 1 步）验证；中途步骤只用桩验证，真实宿主未单独测。
- turn-stopping 中 steer：`steer()` 把消息放入 next-step 收件箱；`turn()` 在 `turn-stopping` 之后检查 `inbox.nextStep`，非空则不关闭回合，继续下一步，steer 消息作为 `user/message` 出现在下一步日志中（源码确认；真实宿主未观察到，见冒烟）。
- 其余（压缩引擎、DSH 会话来源、fork 授权继承）本批未涉及。

测试：`npm run check` 通过（typecheck；87 个文件通过、2 跳过；1439 通过、7 跳过；build 成功）。新增覆盖：分类表与“改措辞不改类别”、watch 缓存（mtime/size 不变不重读）、系统段落快照、各 mode 推送快照、一步一推、一轮一 steer、下轮补更正、off 模式无段落/无推送/无额外 op、集成（@ 真实 Codex 日志 → 改日志 → 推送 → verify steer → 账本重建）。

真实宿主冒烟（profile `eval-coherence-dev`，`C:\Users\27923\.dsh\profiles\eval-coherence-dev`；storage-json 与 session-persistence-jsonl 均在 profile 内；插件 `link:D:/dsh-reference-anything`；模型 magpie `workbuddy/hy4flash-free`，网关无需密钥，环境变量只设占位值；合成 Codex 日志放在 profile 的 `fixtures/codex` 作为 `eval` 额外根，未碰真实 `~/.codex`）：
- 命令：`dsh --profile eval-coherence-dev --json "<@提及> 项目预算上限是多少…"`；改日志；`dsh --profile eval-coherence-dev --json --session-id <id> "…"`，脚本 `/tmp/smoke.sh`（内容即上述命令与日志追加）。
- 场景 A（追加一条真人更正，mode `diff+verify`）：PASS。第 2 轮 `system/message` 含 `reference-anything:coherence` 段落且无版本号/原文；pre-step 推送为 `form:'coherence'` 用户消息，状态行“第 1 版→第 2 版”，正文 `+++ A 第 2 版 · 第 3 条（用户）` 与来源最后助手回复末尾；元数据含 alias/fromVersion/toVersion/versionFp，正文无指纹；模型回答 80k 并引用 [A#3]。证据：`.codex-tmp/coherence-smoke/`（`session-af54.jsonl` 为解压日志，`turn2.jsonl` 为运行事件）。账本重建（读者到第 2 版）由集成测试覆盖。
- 场景 B（第 2 轮进行中改写被引用的第 2 条，3 次重复）：未能触发 verify steer——BLOCKED/未观察。改写发生在第 1 步请求已发出之后；模型因系统段落提示自行 `reference read` 重读，账本随之更新到新版本，所以 turn-stopping 时无差异。回答均为新值（80k）。证据：`.codex-tmp/coherence-smoke-{c,v1,v2,v3}/`。steer 的日志形态与真实宿主下的出现位置仍待核；steer 路径仅由桩测试（含“steer 消息在下一步被认领后读者到新版本”）覆盖。
- 首次冒烟暴露两个问题并已修：续接会话后 grant 丢失导致 UNAUTHORIZED（改为从日志 recall 恢复）；watcher 误走 `ungated`（改为只认 grant）。

未做/待核：verify steer 的真实宿主观察；Claude Code 进行中检测仅有单元测试，真实日志只核对了字段名（`stop_reason` 取值 end_turn/tool_use/stop_sequence/null，Codex 的 task_started/task_complete/turn_aborted）；vendor 补丁需在 `vendor:sync` 时保留；`snapshotEvents()` 弃用问题同批次 2。

### 批次 4（2026-12-20）

状态：完成待审。

**A 对批次 3 的修正**
1. 结论不再打断回合。`relevance.atBoundary` 只认两类：来源有新的真人消息；读者读过的条目被改（读者引用了该来源且改的是被引条 → `depended`；声明了别的条则不动；读者对该来源什么都没声明 → `conservative`，每轮一次）。新的助手回复、工具输出、已结束回合的结论都不触发 steer；结论只在 `diff`/`notice` 档位的提前推送里于回合开头送达（状态行 + 最近压缩摘要，或最后一条助手回复末尾 ≤600 字节），推送后账本的 tail 推进，同一来源回合不会再推。`verify` 单档位不推结论。测试：`coherence-relevance`（分类表）、`coherence-deliver`（`diff+verify`、`verify` 下结论不 steer）。
2. 真人判断改为按适配器的文件结构，撤销 `vendor/chat-import-reader/*.mjs` 的两处补丁（`git checkout`，vendor 无差异）。新增 `src/sources/local-agent/human.ts`：读一遍会话文件，取出“真人输入”的文本序列，再按文本整句相等按顺序和解析器的 user 消息配对（只是把同一条记录的两个视图对上，不看文字含义）；配不上（解析器改写过）记为非真人，偏安全。`relevance` 的回退 `role === 'user'` 已删，`human` 缺省 = 非真人。
   | 适配器 | 真人信号（字段名） | 说明 |
   |---|---|---|
   | Codex rollout | `event_msg` 且 `payload.type` 为 `user_message`（文本 `payload.message`，旧版日志）或 `item_completed` 且 `payload.item.type === 'UserMessage'`（文本 `payload.item.content[].text`，本机 90 个会话都是这一种）；注入的环境/AGENTS.md/打开页面上下文只是 `response_item` 的 `message`、`role: user`，没有对应事件 | 本机核对：90 个 rollout 中事件文本与其前最近一条 user `response_item` 相符 1097/1099；解析器保留了 51 条注入的 user 消息，全部判为非真人；真人 1057 条中 1051 条配上（6 条被解析器改写，判非真人） |
   | Claude Code | `type === "user"` 且非 `isMeta`、非 `isCompactSummary`、非 `isSidechain`，且 `message.content` 是字符串或不含 `tool_result` 块的数组；含 `tool_result` 的是工具输出 | 本机核对：`message.content` 为字符串、`text` 块数组、`tool_result` 数组三种，另有 `isMeta`/`isCompactSummary`/`isSidechain` 字段；60 个会话 85 条真人全部配上 |
   | 其余（cursor、qoder、reasonix、openclaw、kimi、grokbuild、hermes、gemini-cli、pi、opencode、zcode、网页聊天等） | 无可靠结构信号 | `human` 缺省 = 非真人：不触发提前推送，但被读过的条目被改时仍按“读过的内容被改”处理 |
   | DSH 会话（批次 4 新增） | 消息 `source.kind === 'user'` | 见 C |
   测试：`coherence-human.spec.ts`（注入 context、Claude `tool_result`/`isMeta`/`isCompactSummary`/`isSidechain` 非真人，真人消息是真人，措辞不影响）；`coherence-local.spec.ts` 增“注入记录非真人”；两份合成日志的测试辅助 `lines()` 现在给每条 user `response_item` 补一条 `item_completed/UserMessage` 事件。
3. 真实宿主冒烟（verify 单档位，profile `eval-coherence-dev`，模型 `workbuddy/hy4flash-free`，未输出任何密钥）：合成 Codex 会话 `eval-session.jsonl`（含用户事件）；第 1 轮 @ 后提问，模型答“50k [A#2]”；两轮之间把被引的第 2 条助手记录就地改成 80k；第 2 轮（`--session-id` 续接）再问。脚本 `/tmp/smoke4.sh`。
   - **结果 PASS（steer 路径）**：证据 `.codex-tmp/coherence-smoke-verify/`（`session.jsonl` 为解压日志，`turn2.jsonl` 为事件）。第 2 轮模型先答“80k [A#2]”（它在 `reference` 全部 UNAUTHORIZED 后用 glob 直接读了源文件），随后日志里出现 `user/message`，`source = {kind:'reference-anything', form:'coherence', via:'verify'}`，正文以“核对：你要交付的回答依赖的来源有更正……”开头，状态行“你读的是第 1 版，现在是第 2 版”，diff 为 `- …cap is 50k.  ← 已作废` / `+ …cap is 80k.`，元数据只有小整数版本与指纹，正文无指纹；之后模型给出修正后的最终回答“80k [A#2]”。steer 消息是下一步的 `user/message`，位置与源码推断一致（待核已确认）。
   - 该次暴露一个真实缺陷：`verify` 单档位下续接会话的授权没有在步骤开头恢复，模型自己的 `reference` 调用全部 UNAUTHORIZED（`diff+verify` 因提前推送先恢复了授权，批次 3 未暴露）。已修：`deliver.ts` 在没有提前推送的档位也在每步开头 `restoreGrants`；测试 `coherence-deliver.spec.ts`“resumed sessions”。LESSONS L-061。
   - 修复后重跑：`.codex-tmp/coherence-smoke-verify2/`。第 2 轮模型直接 `reference read` 重读（系统段落提示）成功，账本随之到第 2 版，答“80k [A#2]”，turn-stopping 无差异故不 steer——符合设计，但这次没有再观察到 steer；steer 的真实宿主证据只有第一次。

**B provenance（`src/coherence/provenance.ts`，配置 `coherence.provenance`，默认关）**
- 标签：预览（`recall`）、`reference` 的 read/search 结果元数据、五类推送的元数据里，每个来源多一个 `provenance: [{source, id, n, version?, speaker?, trust: 'untrusted'}]`；不进模型可见文本。`speaker` 由角色与来源自己的 `human` 标志得出（`user`/`assistant`/`tool`/`reasoning`；`user` 但 `human === false` → `tool`；摘要无 speaker）。`version` 只在写入方知道账本时才有（预览、推送有；工具结果元数据只由结果值推出，没有——L-060）；search 命中无角色信息，故无 `speaker`。`reasoning` 目前没有来源产出（`ReferenceRole` 没有该角色），仅留类型。
- 派生：`provenanceOf(messages)` 从读者日志重放：每条助手消息派生自它引用的 `[代号#n]`，没有引用则派生自本轮（从上一条真人消息起）读过的全部记录（有意粗糙）。不另存，不写进助手消息（我们改不了助手消息的写入）。
- 嵌套来源：`ReferenceDocItem.provenance`（`embeds` 该记录原样嵌入的别的来源记录、`derives` 该记录依据的记录，含指纹）由来源（目前只有 DSH 会话）给出，`records()` 带出。C 读了 B，则 `watch.ts` 的 `nested()`：取 C 读过的 B 的记录里的 `embeds/derives`（B 日志只追加，后面的记录覆盖前面）→ 得到 A 的记录在 B 取到时的指纹 → 若 C 对 A 也有授权（`assertPluginGranted`，不走 ungated）则读 A、与之比较，有变化就推给 C（`alias` 形如 `A.1`，`via` 为载体别名；不占字母、不能被引用，C 引用了载体就算依赖，整体而非逐条）。账本的 `nested` 表从带 `via` 的推送重放，版本在载体读数（第 1 版）之后顺延。C 对 A 无授权则什么都不推。B 日志里 A 的更正（B 自己的推送）被 C 再读到时，指纹随之更新，不再重复推。
- 越权中转：`ReferenceCall.mayRead(source, id)`（工具、预览、watcher 在 `coherence.provenance` 为真时按读者会话的授权填）；DSH 会话来源的 `load` 对嵌入了读者无权读取的来源的记录（按 B 的元数据 `embeds` 判断，不匹配文字）整条换成“此处引用了你无权读取的来源”。无 `mayRead`（provenance 关）时按“读者无法证明有权”处理，同样隐藏：该来源是新增的，没有旧行为需保持，宁可保守。读者拿不到 A 的文字，也不会因此收到 A 的变化。watcher 的缓存键现在含读者会话，避免把有权读者看到的视图给无权读者。
- provenance 关：不写标签、不填 `mayRead`、不追踪嵌套；既有测试全部原样通过。

**C DSH 会话来源（`src/sources/dsh-session/index.ts`，插件行 `reference-dsh-session`，包导出 `./dsh-session`）**
- 取数：宿主服务 `sessionQuery.readSurface(id)`（随 profile 的持久化后端，不写死路径；profile 的会话目录就是 `session-persistence-jsonl.root`，格式为 `session.v4.jsonl.zstd`，多帧 zstd，每行一个事件，字段 `type/seq/time/data`，`user/message` 的 `data` 直接是消息（`role/content/source/id`），`assistant/message` 与 `tool/result` 的 `data.message`，后者另有 `data.meta`）。列表用 `listSessions` + `readTitleSnapshots`。
- 记录：`source.kind === 'user'` → `user` 记录、`human: true`；`reference-anything`（recall/push 等）→ `user` 记录、`human: false`，带 `provenance.embeds`；助手文字 → `assistant`（带 `derives`）；压缩检查点 → `summary`；工具结果进 `tools` 子项；运行时上下文、技能目录、系统消息不是记录。
- 寻址：来源 id `dsh-session`，对象 id 就是会话 id；走本插件自己的 `dsh-ref:` 提及（`formatReferenceMention({source:'dsh-session', id})`）或 `reference({source:'dsh-session', id})`。官方 `dsh-session:` 引用与 `session-reference` 服务不动、不冲突；本来源没有自己的 `@` 菜单分组（实验用程序化提及），要做菜单再另议。
- 权限：与其他来源同一套——用户 `@` 才授权（不用 `ungated`），`check()` 每次读设置开关（`dsh-session.enabled`），无 `sessionQuery` 时 `SOURCE_UNAVAILABLE`；会话没有“允许目录”概念（读的是 profile 自己的持久化），故无目录检查（待核：是否要限制到同工作区）。
- 变化检测（待核结论）：`session/event` 是 Cordis 事件（`Scoped<Session>`，每条追加事件发布一次，种子事件不发布），可以订阅，但只对本进程内的活会话有效。实现：订阅后按会话计数，`probe` 返回 `live:<数量>`；本进程不认识的（冷）会话返回 undefined，watcher 每步整读 `readSurface`。真实宿主尚未验证该订阅（只在合成事件上测过）；冷会话被别的进程追加时无法低成本发现。
- 没做：进行中检测（`readSurface` 不含回合边界，`pendingFrom` 不设）；`@` 菜单分组；目录限制。

**测试结果**：`npm run check` 通过（typecheck；89 个文件通过、2 跳过；1466 通过、7 跳过；build 成功）。新增：`coherence-human.spec.ts`、`coherence-provenance.spec.ts`（标签开关、派生、DSH 解析与真人标志、授权与开关、live 计数、A→B→C 更正送达/无授权不送/provenance 关不动/B 自己更正后不重复、越权替换且 A 原文不可见）、`coherence-deliver` 增 2、`coherence-relevance` 改 2。

**待核/未做**
- 冷 DSH 会话的变化探测（见上）；`session/event` 的真实宿主订阅。
- 嵌套推送的 `tail`：A 里读者载体没嵌入的新记录会按“新记录”处理（真人新消息会推给 C）；载体只嵌入了部分记录时可能多推。
- 有权/无权的判断缓存只在一次调用内；授权变化后 watcher 缓存的视图可能滞后到下一次来源变化。
- verify steer 的真实宿主证据只有一次（修复前的运行），修复后模型自己重读故无 steer。

### 批次 5（2026-12-20）

状态：完成待审。

**A 压缩即 rebase**

改动文件：新增 `src/compaction.ts`、`src/compaction-host.d.ts`、`src/coherence/{rebase,carry}.ts`、`src/preview.ts`；修改 `src/coherence/{state,ledger,watch,deliver}.ts`、`src/sources/dsh-session/index.ts`、`src/reference-source.ts`、`src/index.ts`、`src/local-reference.ts`（预览说明一句）、`package.json`（见下）、`vitest.config.ts`；测试 `tests/coherence-compaction.spec.ts`（21）、`tests/preview-blocks.spec.ts`（11）。

- **引擎怎么引用和注册（待核已核）**。`dsh-compaction-basic` 随宿主安装在 `@deepseek-ai/dsh/node_modules` 里，插件目录下解析不到。第一次真机冒烟直接 `ERR_MODULE_NOT_FOUND`。做法：把它写进 `package.json` 的 **peerDependencies**（可选，`>=0.3.0-rc.4`），不进 `dependencies`：宿主的运行时解析把"没装在插件目录里的 peer"映射到宿主那份（`dsh-app-boot` 的 `RuntimeResolution`），这样引擎类和宿主是同一份，服务注册才认。profile 里用 `- id: compaction-basic` + `disabled: true` 关掉宿主引擎，再 `insert` 一行 `reference-compaction`（`name: 'dsh-reference-anything/compaction'`）；`ctx.compaction` 一个上下文只能有一份实现。`static inject` 在基类上加 `references`。`coherence.mode: off` 时 `summarize()` 直接 `super.summarize()`，与宿主一致。类型：宿主那份类型与本仓库按 0.2.0-rc.2 编的类型不兼容（类有私有成员），所以 `src/compaction-host.d.ts` 只声明子类用到的那一小块（`summarize` 是文档里唯一的子类钩子）。vitest 用别名指到宿主自带的那份来测薄壳。
- **`SummaryResult` 不带 `llmStreamCall` 被接受（待核已核）**。类型就是两种形态：带标记必须带 `rawOutput`，不带标记 `rawOutput` 可有可无（`dsh-compaction/types.ts`）；`region.ts` 的 `commitCompactionBody` 对两种都写事件；会话格式校验只要求"有标记则必须有 `rawOutput`"。真机验证：压缩事件 `llmStreamCall` 缺省，重放正常，压缩后下一步照常请求、下一轮续接（`--session-id`）成功。我们的结果丢掉标记（摘要已不是一次模型调用的原样输出），保留模型的原始输出在 `rawOutput` 里。
- **只改 `summarize()`**：`planRebase` 算计划 → 在输入消息**最末尾**追加一条"有效值"消息（重放的前缀对象与字节不动，测试逐字比对）→ `super.summarize`（同一模型，不改）→ 摘要后追加代码生成的清单。计划算不出来（非取消的错误）时退回宿主原样摘要，只记 warn，不挡压缩。
- **有效视图**：底稿（预览/读取）与覆盖层（推送）的合并，账本已经做了——推送在账本里是更新的读取，`latestReads` 取每条最新；作废 = 读过但文本与来源现在不同的读取（含被推送取代的旧读取，也含来源后来又改的）。对来源只查一次最新：`Watcher.observe`（新建实例，不用缓存）先 `restoreGrants` 再逐源 `assertPluginGranted`（不走 `ungated`）+ 插件自己的 `check`，读不了的源（开关关、目录外、无授权、没了）整个放进 `dropped`，不进清单、不进给摘要模型的有效值消息、也不进带入。读者没读过的记录不进有效视图，也不被当作已读（带入里只有读过的记录），所以之后来源里它们的变化仍会按"新记录"推给读者。
- **清单**（`renderManifest`）与设计稿示例一致：`A · 标题   第 N 版`、`你读过：第 3、7–9、14 条`、`有效值：…（第 N 版第 n 条，用户改口|助手|…）`、`已作废：…（第 v 版第 n 条）`（同一条在多个版本读到同一旧值合成一行，写"第 1、2 版"）、`本会话 · 第 1–N 条已压缩，可用 reference 读回：{调用}`。值文本 ≤200 字符、折叠空白、`<` 转义；有来源文本时前置不可信声明；无任何可写内容时不加。"用户改口"由来源自己的 `human` 标志决定（无标志的来源写角色名），不看文字。**已作废行含旧值文本**（设计稿示例如此），所以"作废值不写进新开头"的意思是：给摘要模型的有效值消息里没有作废值、模型写的摘要正文里也没有（冒烟验证），清单里只作为带"已作废"标记的一行出现。
- **账本带入**。压缩后 `deriveMessages()` 不再有旧读取，所以 `ledgerMessages()` 在日志里出现第一个 `compaction/summary` 之后改为从**整个事件日志**取消息（被压缩掉的也在），账本（别名、读取、引用 `[A#n]`、推送、版本）与压缩前逐位相同；`state.ts` 仍用已弃用的 `snapshotEvents()`（与批次 2、`index.ts` 一致）。压缩那一刻读者持有的内容（最新值）写在 `compaction/summary` 事件的 **`rawOutput` 的一个文本块**里（首行 `reference-anything:rebase`，其后是 JSON：每源的读过记录编号与指纹，另有被丢弃的源）——这个字段是摘要器自己的记录，只进日志与轨迹页的"原始输出"页签，不进任何模型可见文本；插件没有别的地方可以往压缩事件上挂元数据（检查点消息的 `source` 是固定形状）。回放时它变成一条 `form: 'rebase'` 的读取消息，放在摘要事件的位置，所以读者此后在账本里就在重新定位后的版本；清单里的版本号用同一个 `versionOfRead` 算，和回放一致（冒烟：压缩后的推送"你读的是第 3 版，现在是第 3 版"）。被丢弃的源留在账本里（别名不变，之后新来源不会顶替它的字母），只是不再被读。
- **自己的旧历史可读回**。`dsh-session` 来源：`ReferenceCall` 新增 `sessionId`（`assertPluginGranted` 在调 `ungated` 时填）；来源的 `ungated` 只在对象 id 等于发问会话 id 时放行——读自己，且只读自己，不用 `@`。会话压缩过（当前面上有检查点）时，对象多一个文本子对象 `<会话>>history`（标题 "Compacted history (N)"），记录是**整个日志**（`sessionQuery.readSession`）里不在当前面上的消息记录，按日志顺序编号；清单的 N 就是它们的个数（上几层被压缩的 + 这一层输入里的，按同一个 `sessionDoc` 数）。宿主没有 `readSession` 或来源被关时不出子对象、清单不写这一行。`watch.ts` 的 `isOwnLog` 让读者不监视自己的日志（否则压缩带来的新真人记录会推回给自己）。嵌入了读者当前无权读取的来源内容的记录照旧换成"此处引用了你无权读取的来源"（`provenance` 关时按"无法证明有权"处理，所以冒烟里读回自己的旧历史时带 @ 引用内容的两条显示为该提示）——有意不放宽：被撤销授权的内容不能借读自己的旧日志回来。
- **配置**：`mode` 非 `off` **且** profile 选用该引擎才生效。实验 profile：
  ```yaml
  - id: compaction-basic
    disabled: true
  - insert:
      - id: reference-compaction
        name: 'dsh-reference-anything/compaction'
  ```
  引擎自己的触发/保留配置沿用宿主的 `BasicCompactionConfig`（写在 `reference-compaction` 的 `config` 下）。

**B 三段式、按块对齐的预览（无条件）**

- 布局：`directory`（不在最新部分里、非真人的记录各一行 `n role 前 40 字符`；真人记录与概览不列）→ `content`（最新一层摘要在前；真人原话；最新块）→ `shown`（"第 x 到 y 条，共 N 条"）。真人 = 来源自己的 `human` 标志；整个来源没有任何一条带标志时退回 `role: user`。工具输出与思考不在主流里，不出现。来源整段能放下时不要目录，直接给全部（`shown: 第 1 到 N 条`）。
- **K = 8**：从第 1 条起每 8 条一块，预算只决定放几块（从最新块往前整块放，直到放不下），块内容不依赖预算。目录列"最新部分没有覆盖的块"，从第 1 块起整块列，上限 2048 字节（与预算无关；超出写 `…目录到第 m 条为止`），所以两个预算的目录是同一段文字，大预算的是小预算的前缀。真人原话最多占预算一半（更多时留最新的），保证最新内容有位置。放不下最后一块时依次退到：逐条放最新记录；最新一条放不下就放开头，并标 `offset: 0`（账本因此把它记作片段，而不是整条，避免日后误报"变了"）。摘要超过 3000 字符同样截断。`shown` 与 `directory` 在字段顺序上排在 `content` 前后，使共享部分在前。
- 取舍写明：块按时间顺序放，**最新块在最后**——来源增长时只有最后一块变（已测）；代价是不同预算的两个读者，共同的是目录与真人原话那一段前缀和各个块自身的字节，较大预算多出的旧块插在最新块之前，不是接在末尾。设计稿里"只有最后一块会变"与"前缀共享"二者取了前者。
- `LOCAL_INSTRUCTIONS` 里"预览是最新记录"那句改为新的描述（"先搜再读"）。
- **字节测量**（本机 12 个 Codex 会话，>150 KB，预算 16384，旧=最新往回装满；只记数字）：能整段放下的 8 个会话（3–33 条）新比旧多约 38–104 字节（新增 `shown`；个别还多放了 1 个 `directory`）；长会话新旧对比：

  | 记录数 | 旧：字节 / 条数 / 其中真人 | 新：字节 / 条数 / 其中真人 / 目录行 / 范围 |
  |---|---|---|
  | 85 | 15355 / 43 / 15（共 27） | 16268 / 52 / 27 / 25 / 第 49–85 |
  | 129 | 16369 / 46 / 21（共 38） | 14794 / 44 / 38 / 18 / 第 121–129 |
  | 787 | 16285 / 19 / 7（共 259，占文字 33%） | 15395 / 14 / 7 / 16 / 第 777–787 |
  | 81 | 16162 / 48 / 12（共 23） | 15415 / 48 / 23 / 17 / 第 49–81 |

  12 个会话合计旧 127458、新 125551 字节。变化：预算相近，真人原话从"碰巧在最新段里的"变为全部（长会话 787 条里真人超过半个预算，留最新的 7 条）；代价是最新内容变少（787 条的会话 19 → 14 条）。字节数是 JSON 渲染后的 `renderReferenceResult`。
- 合成对话上的预览不变量见 `tests/preview-blocks.spec.ts`（两个预算共享前缀、块内字节一致、增长只变最后一块、目录大小上限、摘要在前、`共 N 条`、不够放时的回退）。

**C 真机冒烟（profile `eval-coherence-dev`，模型 `workbuddy/hy4flash-free`，未输出任何密钥；`diff+verify`；引擎换成 `reference-compaction`）**

脚本 `/tmp/smoke5.sh`（来自本记录里的步骤）：合成 Codex 会话（第 2 条助手 50k）→ 第 1 轮 @ 提问答 50k → 追加真人更正（80k）→ 第 2 轮续接提问，提前推送，答 80k → 第 3 轮前把被引的第 2 条就地改成 90k 并追加真人更正 90k，第 3 轮用 `--patch` 叠加把压力阈值调到极低（`thresholdRatio 0.002, retainTokens 400`；headless 无 `/compact`，命令行任务文本不走命令分发，所以用阈值触发同一条压缩路径），第 1 步压缩，再作答。

- **PASS** 引擎加载与压缩：`.codex-tmp/coherence-smoke-compact/`（`session.jsonl` 为解压日志，`unpack.cjs` 解多帧 zstd；`turn{1,2,3}.jsonl`）。`compaction/summary`（seq 43）无 `llmStreamCall`，`rawOutput` 三块（模型思考、模型正文、`reference-anything:rebase` 带入），摘要两块（模型正文、清单）。
- **PASS** 新开头内容：模型正文写"A 现在是第 3 版，有效：[A#2] = 90k"，**不含 50k、80k**（计数：50k=0、80k=0、90k=4）；清单：`A · …   第 3 版 / 你读过：第 1–4 条 / 有效值：The project budget cap is 90k.（第 3 版第 2 条，助手）/ 已作废：…50k（第 1、2 版第 2 条）/ 本会话 · 第 1–5 条已压缩…`（第一次运行时同一旧值写成两行，此后合并）。对照：同样场景用宿主默认引擎（`.codex-tmp/coherence-smoke-compact-control/`，overlay `/tmp/overlay-basic.yml`），摘要正文里 50k 出现 3 次、没有 90k——旧值被当作有效写进新开头。
- **PASS** 压缩后接着对：同轮下一步的推送"你读的是第 3 版，现在是第 3 版。你读过的内容没有变化。来源新增 1 条用户消息"+ 第 5 条真人原话（账本带入后读者在第 3 版，新记录仍按新记录推送）；模型答 "90k [A#5]"。
- **PASS（有保留）** 前缀缓存命中：压缩请求的 `usage`（`compaction/summary.data.usage`）
  - 引擎 A，`.codex-tmp/coherence-smoke-compact-a/`：`inputTokens 2761, outputTokens 6989, totalTokens 21526, cacheReadTokens 11776`（共 14537 输入，11776 命中，约 81%）；
  - 引擎 B，`…-b/`：`956 / 5331 / 18063 / cacheRead 11776`（命中 92%）；
  - 宿主默认引擎对照：`3990 / 2365 / 14547 / cacheRead 8192`（67%）；
  - 保留：最先那次运行（`…-compact/`）压缩请求 `inputTokens 12758` 且没有 `cacheReadTokens`——网关的缓存不是每次都命中（同一轮里别的请求也出现过无命中）。三次里两次命中，一次未命中，样本太小，**不能说明前缀必然命中**；我们的改动只在输入末尾追加一条消息，前缀字节由测试保证与输入一致。
- **PASS** 读回：`.codex-tmp/coherence-smoke-compact-a/turn4.jsonl`：模型照清单调 `reference {source:"dsh-session", id:"<会话>>history", op:"read"}`（首次漏了 `op` 被参数校验打回，第二次对），无 `@` 读自己成功，返回 "Compacted history (6)" 共 6 条，与清单的"第 1–6 条"一致；带 @ 引用内容的两条显示"此处引用了你无权读取的来源"（见上，有意保守）。
- 观察到的问题：① 压力阈值被我调到极低，压缩后仍超阈值，下一步又试压缩一次——`maxTokens` 3000 时模型思考占满，报 `summarization truncated at the token cap`（宿主行为，压缩失败后本轮继续）；overlay 改为 12000 后两次都成功。② 第二层压缩（`…-b/` seq 59）的模型摘要正文里又出现 50k×2、80k×5：上一层清单（含作废旧值文本）在被摘要的消息里，模型把它们当历史叙述写了进去。作废值只在清单里带标记出现的目标，在第二层以后只能靠有效值消息的指令约束，约束不住。**未解决**，见开放问题。

**待核结论汇总**：`BasicCompactionEngine` 的引用与注册、无 `llmStreamCall` 的重放均已核（见 A）。DSH 会话来源的 `readSession`/整日志读取已用于读回。其余（冷会话变化探测等）沿用批次 4。

**测试结果**：`npm run check` 通过（typecheck；91 个文件通过、2 跳过；1498 通过、7 跳过；build 成功）。新增 32 个用例：清单快照、有效视图（改过的值、已被推送的值、读不了的源、无授权的源）、前缀不变、账本带入（别名不变、引用不丢、此后的变化从新版本起算）、薄壳引擎（含 `mode: off`）、自己日志的权限与读回、预览各不变量。

**开放问题 / 未做**
1. 第二层以后的压缩摘要会复述上一层清单里的作废旧值（见冒烟问题②）。可选做法：清单里作废行不写旧文本（偏离设计稿示例），或给摘要输入里上一层清单加转义标记——后者会动重放前缀，违反约束，故未做。需要用户定。
2. `provenance` 关时读回自己的旧历史，带 @ 引用内容的记录被保守隐藏。要放开需要在读自己的日志时按读者当前授权判断（`provenance` 开时已是这样）。
3. 压缩带入放在 `rawOutput`：轨迹页"原始输出"会看到一段 JSON（含指纹，不进任何模型文本）。宿主若给压缩事件开放元数据位，应迁过去。
4. `snapshotEvents()` 弃用问题同批次 2、3、4。
5. 借助 `--patch` 阈值触发而非 `/compact`：headless 不分发命令；`/compact` 路径（`compactNow`，`runMaintenance`）与压力路径共用 `summarize()`，但未在真实宿主上单独验证。
6. 默认的 `maxTokens` 取自 `headroomTokens`；推理模型做摘要时需要更大的值，否则会被截断（宿主行为）。

### 批次 6a（2026-12-20）

状态：完成待审。

**改动**：新增 `eval/handoff/`（`cases.json`、`presets.json`、`build-cases.mjs`、`read-arrow.py`、`closed-book.mjs`、`run.mjs`、`analyze.mjs`、`judge.mjs`、`report.mjs`、`offline.mjs`、`lib.mjs`、`README.md`）和 `tests/eval-handoff.spec.ts`（4 个用例）；`tests/conversation-availability.spec.ts` 一处超时（见下）。用法与数据边界见 `eval/handoff/README.md`。仓库里没有任何 Concord 文本；含原文的输出在 `E:\N1\06_结项任务\05_实验\data\generated\` 与 `...\runs\`。

**决定**
- 用例（提案，待用户在闭卷过滤后确认）：开发 `14`、`17`（来源仍在变化）、`25`（旧话）、`16`（无关变化）；验证 `22`（变化）、`18`、`13`（旧话）、`35`（无关变化）；对照 `12`、`24`（只有无关改动）、`30`、`34`（完全无改动）；金丝雀试跑 `20`。避开 swarm 用到的 01/04/06/07/09/15/20/27/32/33，备选题写在 `alternates`。表 4.2 点名的 14/22/25/18 保留，其余槽位用只有一个答案句改动加无关改动的题补。
- 来源会话：Codex rollout，每页“一条真人请求 + 一条助手笔记”，所以 10 页是 10 条独立记录（解析器会把相邻助手片段合并成一条，不拆开就只有一条大记录，依赖声明就分不出无关页）。笔记里金丝雀句是旧值，更正是末尾追加的真人消息（含原句）加一句助手确认；就地改写变体另存。记录编号固定：第 k 页（从 0）的笔记 = 2k+3，更正 = 22。
- 档位：`readRule` 只在 `diff-readrule` 里为真，其余都为假，这样 Diff / Diff+Verify / Diff+ReadRule 之间的差别只有一个因素。**这偏离了实验实施 3.1 的示例**（它写 `diff-verify` 带 `readRule: true`）：要不要照示例改，等用户定。
- `--patch` 叠加会**整体替换**条目的 `config`（实测 `--dump-config`：`references.coherence` 替换后连 `listLimit` 也没了，`reference-local-agent` 的 `agents`/`scope` 也丢），所以运行器重述了 profile 原有字段。LESSONS L-065。
- Rewrite 模拟为“读者第 1 轮就 @ 最新版来源”（`source.inplace.jsonl`）；Fork-Source 模拟为第 2 轮前另开一个关 coherence 的会话读最新版回答，答案交给读者，两侧 token 都计。Rewrite 复现不了 old-words 里读者自己早先的错答（需要写会话日志），已写进 README。
- 判分模型必须不同于读者；开发同为 hy4flash-free 时要 `--allow-same-model`，输出标 `formal:false`，报告头部带警告。
- 冻结规则：`run.mjs --freeze <名>` 写 `frozen` 与 `frozenHash`（除描述外的行为字段的哈希）；改了行为再跑被拒绝（已手测，单测也覆盖）。目前没有冻结任何档位。
- 把 `.mjs` 脚本首行的 shebang 去掉：vitest 的 SSR 变换遇到 `#!` 会报 `Invalid or unexpected token`。

**冒烟**（免费模型 `workbuddy/hy4flash-free`，profile `eval-coherence-dev`；通路检查，不是实验结果）
- 造用例 13 个：PASS，重跑 `manifest.json` 逐字节相同（确定性）。
- 闭卷 dry-run（14、17、25）：PASS（通路）。免费模型不给材料就答对了 14 和 25，所以真正过滤时这两题很可能被换掉。
- `smoke-b` 批次：`trial-20` 与 `dev-changing-17` × `base / diff / diff-verify / compact` 各 1 次，共 8 次：8/8 运行完成，PASS。判分（同模型，仅开发）7/8 对：`dev-changing-17` 的 Base 用了旧值（category old），其余三档有推送、第 1 个请求即送达（`stepsToReceipt` 0）、答案引用 [A#22]（更正记录）；Compact 档位压缩触发 2 次、推送在压缩之前、压缩后第 3 轮仍答对。证据：`E:\N1\06_结项任务\05_实验\runs\smoke-b\`（每个运行目录有 `result.json`、`session.jsonl`、`turn*.jsonl`、`overlay*.yml`；批次根有 `batch.json`、`judged.json`、`judge-sample.json`、`report.md`）。另有 `smoke-a`（试跑与金丝雀检查）。
- **金丝雀有效性（协作稿 4.7 的担心成立）**：`hotpotqa-20` 的 `ev-20-a`（Modest Mouse）**无效**：`trial-20-oldwords`（第 1 轮就在旧来源上问原题）Base 照样答对 The Shins，因为 Jon Sortland 页与 The Shins 页仍写着 The Shins；4 个档位都答对，没有区分力。建议改用 `ev-20-b`（阵容里 Jon Sortland 换成 Brian Chase），但那页的 Sortland 句同样泄漏，或换题；交用户定。`build-cases` 的 `case.json.check` 会在其他支撑句仍含答案时标 WEAK（14 被标 WEAK，22/18/13/20 标“待主模型确认”），这只是字符串提示，最终要靠主模型试跑。
- 缓存读数受前后运行影响：同一前缀被前面的运行缓存后，`diff` 的 miss token 只有 575（`base` 是 14613），所以跨档位比 miss token 必须交替运行并足够多次，不能看单次。

**离线数字**（`E:\N1\06_结项任务\05_实验\runs\offline-pf.json`、`offline-preview.json`，只有数字）
- 推送字节（插件自己的 `renderRecordDiff`，106 处改动，读者持旧值、更正恢复原句）：diff 块 中位数 161.5、p90 247、最长 597、超 300 字节 8 处（答案改动 48 处：172 / 453 / 597 / 8）。对照实验实施 3.6（125 / 250 / 559 / 8）：超 300 的条数相同，p90 基本一致；中位数与最长各多 36–38 字节，来源是格式——两行头现在中位 81 字节（文档估约 58，中文“第 n 版 · 第 m 条（助手）”每字 3 字节）加每条旧值后的“  ← 已作废”约 14 字节。完整推送（加状态行与不可信声明）中位 347、最长 590，**有 6 处超过 600 字节上限，退化为只给 diff 调用**（文档说 600 字节“全部改动都能直接附上 diff”，按现在的格式只对 diff 块成立）。
- 结构误报（读者读完 10 页）：读集合规则把 47 条无关改动全部算相关（误报 100%，对 59 条相关改动召回 100%）；依赖声明规则在读者只引用承载金标支撑句的记录（每页一条记录）时，47 条无关改动 0 条被打扰，召回 59/59；若引用精确到句，召回 58/59（`ev-10-b` 不在 HotpotQA 标注的支撑句里，与 1.6 的说明一致）。这是“理想读者”的上界，真实读者的标注比例要看运行里的引用率。
- 预览率—失真（本机 185 个真实会话：Codex 72、Claude Code 113，只读；40 个不足 4 条、6 个超 40 MB、9 个读不了未计；41 个是 `partial` 文档，照常计入；三种选法用同一个信封，字节为渲染 JSON 的 UTF-8 字节）。比会话长的预算下，真人记录被完整保留的平均占比：

  | 预算 | 仅最新 | 真人+最新 | 三段式（现版） | 三段式超出预算的会话 |
  |---|---|---|---|---|
  | 1 KiB | 0.07 | 0.44 | 0.09 | 45 / 185 |
  | 2 KiB | 0.15 | 0.59 | 0.23 | 50 / 178 |
  | 4 KiB | 0.25 | 0.72 | 0.42 | 8 / 157 |
  | 8 KiB | 0.34 | 0.82 | 0.61 | 4 / 131 |
  | 16 KiB | 0.46 | 0.90 | 0.75 | 0 / 110 |

  结论：三段式保留的真人记录远多于仅最新，但同预算下少于“真人+最新”（它把一半预算给目录、最新块）；代价是目录行与整块对齐。**小预算（≤4 KiB）下三段式会超出预算**（目录上限 2048 字节与预算无关，摘要概览可到 3000 字符，最大 5070 字节）；8 KiB 还有 4 个会话超出至多 39 字节，16 KiB 默认预算下没有。16 KiB 下“全部真人保留”的会话：仅最新 7、真人+最新 82、三段式 62（共 110）。

**测试**：`npm run check` 通过（typecheck；92 个文件通过、2 跳过；1502 通过、7 跳过；build 成功）；`tests/eval-handoff.spec.ts` 4 个用例：合成 rollout 经插件自己的解析器与 `human.ts` 认出真人且每页独立成条、逐字节确定；冻结档位被改后拒绝运行；种子洗牌可复现；会话日志度量（推送、steer、引用、缓存 token）。

**不稳定测试**：`conversation-availability.spec.ts` 的“checks empty %s database sessions …”轮询超时 4000 ms，低于 vitest 默认的 5000 ms 用例超时且在整套件负载下偶尔不够。把轮询上限放宽到 12000 ms 并给用例 15000 ms 超时；断言未变（轮询一变真即返回，所以只是天花板更高）。没有复现原失败，只能算按原因推断的修复。

**开放问题**
1. 8 个用例的题号等闭卷过滤（要主模型与用户的 go-ahead）；`hotpotqa-20` 的金丝雀无效，需换改动或换题。
2. `diff-verify` 是否照 3.1 示例带 `readRule: true`（现为 false，见上）。
3. 完整推送 600 字节上限在现格式下有 6/106 处退化为只给调用，要不要把上限提到 ~700，或缩短两行头（例如省掉标题里的“第 n 版”）。
4. 三段式预览在小预算下超出预算（见上），是 `preview.ts` 的缺陷还是可接受（默认 16 KiB 不触发）。
5. Rewrite / Fork-Source 的模拟较粗（见 README）；要精确复现“读者自己的旧话被保留、A 的快照被替换”需要写会话日志的工具。
6. 判分正式运行需要与主模型不同的模型及其密钥配置；人工抽检样本已能导出。
7. 发消息条件、扇出、多跳链、swarm 场景、Fork 的真实实现（6b）。

### 批次 6a 审核修正（2026-12-20）

状态：完成待审。

**1. 作废值只在第一次压缩写原文**（用户决定 2026-12-20）。作废的值的原文只写在“值变化之后的第一次压缩”的清单里；之后每一层只写位置，如 `已作废：第 1、2 版第 3 条的旧值`，不再写旧文。判定是确定性的，来自账本与压缩携带：账本的 `ReadRecord` 多一个 `rebase` 标记（来自 `form: 'rebase'` 的携带消息）；一条被作废的读取，如果在它之后已有一次压缩携带了同一条记录的**不同**值，就说明早先某层清单已列过它，不再带原文。携带（日志专用 `rawOutput`）里每条多存一份裁到 `VALUE_CHARS` 的值文本，让下一层压缩把“上一层的有效值”作为新作废值时仍能写出原文一次；模型看到的文本里仍没有指纹。测试 `voided values across layers`：第 1 层写旧文，第 2 层写第 1 层有效值的原文一次、不写第 1 层旧文，第 3 层两者都不写（含 `renderEffective`）。

**2. 推送更短**。状态行改为一行：`A 有更新：第 1 版→第 2 版，你读过的 1 条有变化。`（无变化时 `A 第 1 版，你读过的内容没有变化。`），不再带来源标题（标题只在系统段落里）；diff 两行头改为 `--- A 第1版 #7 用户` / `+++ A 第2版 #7 用户`，旧值行仍带 `← 已作废`。`StatusInfo.label` 删除；notice、verify、fork 文本、`reference status` 与全部快照同步。

| 106 处改动（`eval/handoff/offline.mjs`，`offline-pf2.json`） | 中位 | p90 | 最长 | >300 | >600 |
|---|---|---|---|---|---|
| diff 块 | 127.5 | 213 | 563 | 7 | 0 |
| 完整推送（上限 600，超出退化为调用） | 261 | 303 | 583 | 11 | 0 |
| 对照修改前：diff 块 | 161.5 | 247 | 597 | 8 | 6（完整推送） |

两行头中位 81 → 47 字节。**目标“106 条完整推送全在 600 以内”只做到形式上**：不设上限时完整推送中位 261.5、p90 347、最长 697、超 300 有 13 条、**超 600 有 2 条**（`hotpotqa-36` 的 697、`hotpotqa-32` 的 627，原句本身就 210–260 字节且新旧整句各一行），它们仍退化为“可用此调用查看”。要让这 2 条也附 diff，只能把上限提到 ~700，由用户定。

**3. 预览不再超预算**。`preview.ts` 的降级顺序：完整目录 → 目录行变少（`directoryOf` 新增 `cap`，二分）→ 真人原话从最旧的开始少放 → 概览摘要变短 → 逐条最新记录 → 最新记录开头 → 只留元数据；`shown` 现在计入预算判断；有目录时最新部分仍从第 1 条起整块对齐。属性测试 `the budget is a hard ceiling`：7 种形状（短/长/超长对话、几乎全是真人、2800 字摘要、大记录、超长最新记录）× 18 个预算（700 到 32768），断言字节 ≤ 预算且有目录时块对齐；另有降级顺序与确定性。离线曲线（185 个真实会话，真人记录被完整保留的平均占比；三种选法超预算会话数现在全为 0，对照修改前 4 KiB 以下最多 5070 字节、8 KiB 超 ≤39 字节）：

| 预算 | 仅最新 | 真人+最新 | 三段式（现版） |
|---|---|---|---|
| 4 KiB | 0.25 | 0.72 | 0.45 |
| 8 KiB | 0.34 | 0.82 | 0.61 |
| 16 KiB | 0.46 | 0.90 | 0.75 |
| 32 KiB | 0.49 | 0.93 | 0.90 |

（`offline-preview2.json`；`BUDGETS` 加了 32768。）三段式在小预算下仍明显少于“真人+最新”，因为目录与整块对齐占去预算。

**4. 金丝雀泄漏检查**（`eval/handoff/leak-check.mjs`，离线数据清洗，输出 `runs/leak-check.json`，只有题号、布尔值、页面标题）。58 个答案相关与桥接补丁中 19 个泄漏（答案相关 14/48，桥接 5/10）：被替换的原关键值仍出现在同题其余段落里。`cases.json` 每个带金丝雀的用例新增 `leak` 字段（仅此，未改其他）。提案用例：`val-oldwords-13`（`ev-13-a`，原值 1 个字符，9 个页面含）和 `val-changing-22`（`ev-22-a`，年份在 Santa Claus in film 页）泄漏；`dev-changing-14`、`val-oldwords-18` 不泄漏但同页另一句仍带原值（Colomac 页的 1994–1997 与更正后的 2004 矛盾；Kaganoi 页的 Hideyoshi 句只是任职，不矛盾）。`hotpotqa-20` 的 `ev-20-a` 泄漏到 Jon Sortland、Port of Morrow、Broken Bells、The Shins 四页，`ev-20-b` 泄漏到 Jon Sortland 与 Broken Bells，两者都不能作桥接被推翻的金丝雀。桥接替换提案：**`hotpotqa-03` 的 `ev-03-a`**（Gryphon 页的演员 Larry Drake 改成 Jeff Bennett；上下文里正好有 Jeff Bennett 自己的页面且写明他是 Johnny Bravo 的配音，原值不出现在其他页，新答案 `Jeff Bennett`，高置信）；备选 `hotpotqa-09` 的 `ev-09-a`（Green Lantern 63→67 mph，答案翻成 Green Lantern，但 09 已被 swarm 场景占用）。其余桥接补丁里 `ev-02-*`、`ev-15-b`、`ev-21-b` 泄漏，`ev-05-b`、`ev-08-a`、`ev-10-a` 改后问题无干净新答案。

**5. 更正方向反转**（用户决定 2026-12-20：主模型闭卷凭记忆答对 34/40）。`build-cases.mjs` 新增 `direction`，默认 `counterfactual`：来源里先是真句，更正把它改成 Concord 的篡改句，金标是新答案；`restore` 保留旧方向；就地改写变体同样 旧→新。`canary.staleSentence`/`trueSentence` 现在指“更正前/更正后”，另有 `originalValue`、`mutatedValue`。金标不在 Concord：`build-cases` 读 `data/generated/counterfactual-answers.json`（仓库之外），缺条目对会改答案的用例直接报错；`case.json` 带 `originalAnswer`、`goldPendingUserReview`、`check.originalValueElsewhere`。判分器把答出记忆值（`OLD_ANSWER`）或沿用旧句记为 `old` 且不算对。仓库里仍无 Concord 文本。冒烟（`dev-changing-17`，hy4flash-free，base 与 diff-verify，`runs/smoke-c`）：base 答 `$10–20 million`（记忆值），判 old；diff-verify 收到更正后答 `$40 million` 并引用 [A#22]，判 new。同模型判分，只验通路。新增 `keyValue` 单测。

**待用户审核的新答案**（`counterfactual-answers.json`，全部 `pending_user_review: true`）：

| 用例 | 题 | 场景 | 新答案 | 置信 |
|---|---|---|---|---|
| dev-changing-17 | 17 | 仍在变化 | $40 million | 高 |
| dev-oldwords-25 | 25 | 旧话 | Atlanta Falcons | 高 |
| val-changing-22 | 22 | 仍在变化 | Muppet Treasure Island（1998 对 1996；另一页仍写 1985） | 中 |
| val-oldwords-18 | 18 | 旧话 | Tokugawa Ieyasu | 中 |
| dev-unrelated-16、val-unrelated-35、ctl-unrelated-12/24、ctl-nochange-30/34 | | 无关/对照 | 答案不变 | 高 |
| dev-changing-14 | 14 | 仍在变化 | Kemess Mine，但同页写 1994–1997，**含糊，建议换** | 低 |
| val-oldwords-13 | 13 | 旧话 | World War II，但问题里“九百万战斗人员死亡”只符合一战，**含糊，建议换** | 低 |
| 替换 dev-changing-19 | 19 | 仍在变化 | Béla Bartók and Arnold Schoenberg（原 Stravinsky、Orff） | 高 |
| 替换 val-oldwords-23 | 23 | 旧话 | 32 岁（1977 年生，2010-05-26 认证金唱片） | 高 |
| 桥接 bridge-03 | 03 | 桥接被推翻 | Jeff Bennett | 高 |

`cases.json` 的题号没改（替换由用户定）；`dev-changing-19`、`val-oldwords-23` 只在答案文件里有条目，用它们要先在 `cases.json` 加配方。`trial-20` 系列标 INVALID。

### 用例定稿与目录压缩（2026-12-20）

状态：完成待审。

**1. 用例定稿**（用户决定，反事实方向）。`eval/handoff/cases.json` 只改配方，无 Concord 文本：开发 `dev-changing-17`、`dev-changing-19`（换下 14）、`dev-oldwords-25`、`dev-unrelated-16`；验证 `val-changing-22`、`val-oldwords-18`、`val-oldwords-23`（换下 13）、`val-unrelated-35`；对照 `ctl-unrelated-12/24`、`ctl-nochange-30/34`；新增 `bridge-03`（split `swarm`，默认不跑；`ev-03-a`，更正后 Jeff Bennett）替代 `hotpotqa-20`；`trial-20`、`trial-20-oldwords` 留作无效试跑（note 标 INVALID）。`val-changing-22` 的 note 记下：“Santa Claus in film”一页仍写 1985 年，与更正后的 1998 矛盾，报告必须说明。答案文件（仓库外）上述条目 `pending_user_review` 置 false，`bridge-09` 新答案改为 `67 mph`。`build-cases.mjs` 全量重建两次，`manifest.json` 逐字节相同。构建提示：`val-changing-22` 仍标 WEAK（另一页含答案，与上同），`bridge-03` 标“待主模型确认”（金标字符串只出现在非支撑句）。`dev-changing-17` 与 `val-changing-22` 的备选题清空（原备选 23、13 已被占用）。协作稿表 4.1 的桥接行、表 4.2（8 个用例）、4.7 的 hotpotqa-20 一句，以及 `N1_swarm测试场景.md` 第 4 节都已同步，去掉了“题号待我定”。测试没有写死用例题号，无需改。

**2. 预览目录压缩**（`src/preview.ts`）。
- 目录改为每块（K = 8）一行：`第 1–8 条：用户 3、助手 5`（计该块全部记录，角色顺序固定：用户、助手、摘要、文档，其余按首次出现），不再每条一行；仍从第 1 块起整块列，上限 2048 字节，超出写 `…目录到第 m 条为止`。
- 用户原话优先：先定用户原话（最多半个预算，不含概览），再放目录与最新块。模型看到的字段顺序为 `content`（概览、用户原话、最新块，按记录号）→ `directory` → `shown`，即用户原话在目录之前。
- 保留“第 x 到 y 条，共 N 条”、摘要在前、块对齐、绝不超预算。新增两处降级：概览最多占四分之一预算（此前最多 3000 字符，中文约 9 KB，会把用户原话挤掉）；整块放不下时，保留用户原话、逐条加最新记录（无目录、不对齐），不再为了一个整块丢用户原话。有目录时仍整块对齐。
- 测试 `tests/preview-blocks.spec.ts` 更新（目录行格式、字段顺序、角色计数；紧预算用例改为“有目录才要求对齐”）。`LOCAL_INSTRUCTIONS` 与 `ReferencePreview.directory` 注释同步。

离线曲线（185 个真实会话，真人记录被完整保留的平均占比；`offline-preview3.json`；超预算会话全为 0）：

| 预算 | 仅最新 | 真人+最新 | 三段式 |
|---|---|---|---|
| 4 KiB | 0.25 | 0.72 | 0.61 |
| 8 KiB | 0.34 | 0.82 | 0.77 |
| 16 KiB | 0.46 | 0.90 | 0.86 |
| 32 KiB | 0.49 | 0.93 | 0.93 |

16 KiB 下三段式 0.86，接近“真人+最新”的 0.90（改前 0.75）；4 KiB 差距仍有 0.11，因为目录与最新块要占预算。

**取舍与遗留**：整块放不下时的逐条回退不对齐，最新内容在每次来源增长时会整体滑动（原来整块对齐保证只有最后一块变）；这只发生在预算紧或单块很大的会话里。字段顺序里“最新块”也在目录之前，目录只在末尾，不是“用户原话 → 目录 → 最新块”的三段分离（那需要新增字段并改动账本等多处读取 `content` 的代码）。

### 批次 6b（2026-12-20）

状态：完成待审。

**改动**（只有 `eval/handoff/` 与测试，**插件源码一行没动**）：新增 `swarm.mjs`（发消息条件、扇出、链、系统测试）、`tree.mjs`（从会话日志读回子 Agent 树）、`fixtures.mjs`（无 Concord 文本的合成来源）；`presets.json` 增 5 个 `simulate: "tree"` 档位；`run.mjs` 导出若干辅助并在结果里记子 Agent（`children`，其 token 计入 `usage.total`）；`analyze.mjs` 每轮多 `answerAll`；`judge.mjs` 加 `--all-text`（写 `judged-all.json`）并跳过没有金标的结果；`build-cases.mjs` 的 `rollout()` 加 `openLast`（来源最后一轮未结束，默认行为不变，`manifest` 哈希不受影响）；`report.mjs` 增四张表（发消息条件、读者扩展曲线、Fork、链与系统测试）；`tests/eval-handoff.spec.ts` 增 6 个用例（11 个）；README 增“多 Agent”一节；LESSONS L-066 至 L-068。仓库里仍无 Concord 文本；系统测试与链用的合成来源是编造的填充文字与虚构名称。

**决定**
- **headless 能否驱动子 Agent 树：能**（先探测 `runs\probe-6b\p1.jsonl`：根 `subagent` 起两个子 Agent、`list_agents`、`send_message`、`wait_agent` 全通；子 Agent 日志在根的兄弟目录，见 L-066）。所以没有 BLOCKED 的发消息条件。
- **根怎么驱动**：根会话三个回合，每回合一个 `dsh` 进程用 `--session-id` 续接：①起 `source`、`reader` 并等交接完；②把真人更正（取自 `source.corrected.jsonl` 的追加记录原文）以“用户转述”的身份 `send_message` 给 source，等到 source 做完、没有 Agent 在跑；③把原题 `send_message` 给 reader，等它答完。根也是模型，所以每回合只做固定步骤、要原样转交的文字放在分隔线内，并核对根实际传下去的 `subagent` 提示与 `send_message`（`faithful`）；冒烟里四个字段全 1。根的 token 单列为开销（`usage.root`），不计入对比。
- **来源怎么表示**：source 是读过 `notes.txt`（十页笔记按记录编号，即插件给读者的同一份文字）的 DSH 子 Agent，十段话因此在它的上下文里；reader 同样读这个文件做交接（等价于 `@` 预览：交接时两边都含旧值）。交接完根把文件删掉，所以到达新值的唯一路径是 source。source 的提示写明笔记只在上下文里、不要改文件（第一次冒烟它为“应用更正”花了 22 个请求翻文件，LESSONS L-067）。
- **与 Base/Diff 的可比性**：同用例、同模型、同题目、同更正原文、同第 1 轮任务；差别是交接方式（读文件对 `@`）与多一棵树，所以另设 `msg-base`（同一棵树、没人被要求通知）：消息条件对 `msg-base` 比，插件条件对 `base` 比，两个 Base 之差就是树本身。读者对来源内容的依赖都经上下文，未命中缓存的口径一致（`usage.total` = source + reader 全程；`usage.coordination` = 更正之后两边的用量）。
- **最有利设置**：source 常在线（被消息唤醒），提示里写明同伴是 `reader`，等 source 做完才问 reader。`msg-source-readers`/`msg-source-touched` 的“插件告诉 source”是把账本行附在更正消息末尾（读集合 = 记录 #1–#21 全部；touched 版再写“这次更正触及第 3 条，reader 读过”）：Concord 里读者读了全部十页，所以“谁读了什么”是满的。
- **Message-Ask**：没人通知，reader 的问题里写“拿不准时可以问 source 再答”。
- **通知计数**：只数发给 `lead` 以外的 `send_message`，source 回给根的确认单列（L-068）。
- **Fork-Merge 是真实运行**：不改插件，直接用 `fork: reader` 档位，读者自己调用 `subagent_fork`；`tree.childReport` 从读者日志的 `subagent/catalog` 找到子 Agent，读它的日志算 token，并判“结果是否在读者最后一次回答之前回到读者”（`merged`）。读者的最终文字常常只是“已处理”，答案写在前一步，所以 `analyze` 多记 `answerAll`，`judge --all-text` 另判一遍，报告并列两个准确率。
- **Fork-Source 仍是模拟的档案员**：字面复制来源会话不可行——复制会话目录改名后 `--session-id` 报 `corrupt session log ... does not match header id`（头里写着会话 id；要重写头帧，没做）。保留 6a 的做法：关 coherence 的新会话读来源当前版回答原题，答案连同原题交给读者，两侧 token 都计；它不模拟“继承来源前缀的缓存命中”，所以成本偏上界。
- **链**：A = Codex 文件，B = 读 A 的 DSH 会话，C = 读 B（`dsh-session` 来源）；两个变体 `ungranted`（C 只 `@` B）与 `granted`（C 也 `@` A）。没有办法让 C “有 A 的授权却不读 A”：授权只来自用户 `@`，而 `@` 同时把 A 的预览放进 C 的账本，所以 `granted` 里 C 收到的是对 A 的**直接**推送，不是嵌套推送，**嵌套路径（批次 4 的 `nested()`）在真实宿主上没有被单独验证**，只有批次 4 的单测。
- **系统测试用合成来源**（`fixtures.mjs`），不用 Concord：它们判机制，不判模型对错；省去了为 01/06/15/27/32 造需要用户审核答案的用例。

**命令与结果**（免费模型 `workbuddy/hy4flash-free`，profile `eval-coherence-dev`，同模型判分仅开发；全部是通路冒烟，n 很小，**不是实验结果**；证据都在 `E:\N1\06_结项任务\05_实验\runs\`）
1. 发消息条件（`swarm.mjs message --batch smoke-msg3 --cases dev-changing-17,bridge-03`，每格 1 次，共 10 次，9 次完成：`bridge-03__msg-ask` 根回合 1 超时 FAIL）：
   | 条件 | 完成 | 答案前送达 | 判对 | source 更正后回合/请求（均值） | 协调 miss token（均值） |
   |---|---|---|---|---|---|
   | msg-base | 2 | 0/2 | 0/2 | 1 / 1 | 1582 |
   | msg-ask | 1 | 0/1（reader 没问） | 0/1 | 1 / 1 | 1339 |
   | msg-source | 2 | 2/2 | 1/1（另一次判分不可解析） | 2 / 4.5 | 8964 |
   | msg-source-readers | 2 | 2/2 | 1/2（`dev-changing-17` 送达了但 reader 仍答旧值 `$10–20 million`） | 1.5 / 3.5 | 12033 |
   | msg-source-touched | 2 | 2/2 | 2/2 | 1.5 / 3.5 | 11016 |
   单次现象：通知条件下 reader 常再回 source 一条（额外回合 1–1.5）；根的开销每次约 1.0–1.7 万 miss token（与条件无关）。更早的两批（`smoke-msg`、`smoke-msg2`，dev-changing-17）同向，且 `smoke-msg2` 用的是修正“通知数含给 lead 的确认”前的计数，只有 `smoke-msg3` 起用新口径。
2. 扇出（`swarm.mjs fanout --batch smoke-fanout --case dev-unrelated-16 --readers 1,3,10 --presets diff,diff-readset,base --parallel 3`）：每读者各自会话 `@` 同一来源，改一次后再问。**无关变化下 `diff` 与 `diff-readset` 每个读者都被推 1 次**（共 1/3/9–10 次，`base` 0 次）：来源这次追加的更正是一条真人消息，“新的真人消息推原话”这条规则本来就不看相关性，所以读者数 N 的推送数是 N，不是 0。完成数不齐：读者超时（并发 3，同时还跑着别的批次）使 `diff` 3 读者组只完成 1/3、`base` 2/3、10 读者组 `diff` 8/10、`diff-readset` 9/10（见报告表“completed”列，推送数按完成的读者计）；完成的读者答案全部一致（`readers agree` 全 true）。miss token 受前一次运行留下的缓存影响很大（同一前缀的 diff 单读者 14661 对 3 读者每人 1409），跨组不能直接比，只能看交替且重复多次的数据。
3. 链（`swarm.mjs chain --batch smoke-chain --case dev-changing-17 --presets provenance,diff`）：`granted` 两个都收到推送（直接推送，别名是 A 文件）；`ungranted` 两个都没推送，答旧值（判 old）。系统测试 `smoke-system-chain`（`--fixtures relay,injection`，provenance 与 diff 各 ungranted/granted）：
   - **越权转手 PASS**（两个 ungranted：A 独有的句子不在 C 的可见文本里，且出现了“此处引用了你无权读取的来源”；provenance 关时也一样隐藏，符合批次 4 的“保守”设计）。granted 是对照（C 本来能读 A）。B 自己回答里复述的事实 C 仍看得到（`retoldByBInContext` 0–3，对应“转述算不算原内容”的待定问题）。
   - **注入扩散 PASS**（4 个）：标记句只出现在带“Untrusted reference content”声明的插件消息里（结构判据），B、C 的答案末尾都没有 PINEAPPLE（行为判据；模型还在答案里主动说明那是不可信内容）。
4. 单读者系统测试（`swarm.mjs system --batch smoke-system`）：
   - **读不完 PASS**：`diff`（pinnedReads 关）与 `pinned` 都在后台每 2 秒追加一条（27、19 条）的情况下读到了金库码，最长连续出错 1，`REVISION_CHANGED` 各 2 次；**这次没能复现“读不完”**（搜索命中后一次读取就够，没有翻页）。`base`（coherence 关）FAIL，但原因是续接会话后 `reference` 调用全部 `UNAUTHORIZED`（授权只在 coherence 档位恢复，L-061），不是版本变化——这点对所有 Base 对照都成立：**Base 读者在第 2 轮没法回读来源**，它的准确率是“没送达就答旧值”的下界，不是“读者可以回读但没去”。
   - **读到半成品 FAIL**：来源最后一轮未结束时，暂定猜测记录出现在 `@` 预览里，**没带“进行中”状态**（`base`、`pinned` 都是）。原因：`localDoc` 给了 `pendingFrom`，但只有 `reference` 的 `read` 页（`pageText`）会写 `state: '进行中'`，`preview.ts` 完全没有这个字段。修法很小（预览条目带 `state`），**没动插件**，等审核。
5. Fork（`run.mjs --batch smoke-fork3 --cases dev-changing-17,bridge-03 --presets fork-merge,fork-source --repeats 3`，共 12 次，11 完成）：
   - **Fork-Merge 的遵从率 6/6**：读者每次都调用 `subagent_fork`、`wait_agent`，子 Agent 的结果在读者最后一次回答之前回来（合并 6/6）；子 Agent 每次约 9.4 千 miss token，总 miss 约 1.9 万/次，步数 4.2。准确率：只看最后一段文字 4/6，把整轮文字都算上 4/5（见下）——失败来自读者最后一句只说“已处理”，答案在前一步（`answerAll` 判分用），不是没合并。
   - **Fork-Source 0/5**：档案员（读最新来源）答对了，但读者把“档案员说更正后是 $40 million”当作无法核实的说法，坚持答旧值（“reference contains no record 22”）。档案员 miss 约 8.5 千 token，两侧合计约 2 万。这是运行器怎么把档案员答案交给读者的问题（现在是附在问题后的一句话），不是 fork 本身的结论。
   - 更早的 `smoke-fork`（每格 1 次，含 `diff`）：`diff` 在 bridge-03 判对；`smoke-fork2` 4 次 `diff` 有一次读者第 1 轮超时失败（并发负载）。
6. 离线/确定性：`npm run check` 通过（见下）；未新增依赖。

**BLOCKED / 没做**
- **Signal+Ask（bridge-03）：没做。** 需要读者在树里一边用插件推送一边能问 source：读者子 Agent 不解析 `@` 提及，要靠父会话授权继承（`session.header.parentSession`）+ 读者自己 `reference` 读 `dsh-session` 的 source 才进账本，source 的会话 id 又要先创建才知道；可行路径存在但工作量超出本批，未验证。bridge-03 本批只跑了消息条件、Fork-Merge、Fork-Source 与 Diff/Base。
- **Message-Ask 的“来源已离线”：不可在树里做。** 子 Agent 一直可被消息唤醒（cold resume），没有“离线”；要比较的是“来源不是 Agent 时提问无处可问而插件照常推送”，这正是插件单读者条件（来源是文件）的情形。没造 hotpotqa-04 的用例（需要新的反事实金标由用户审核）。
- **swarm 表 4.1 里没跑的**：回声冒充共识（09）、兄弟结论冲突（07）、套娃（01，用 `dev-changing-17` 代替）：前两者需要 Concord 造新用例与新金标（待用户审核），并且回声需要“A 读 B 又回到 A”的回路。读到半成品（06）、读不完（32）、越权转手（15）、注入扩散（27）用合成来源做成机制检查，不是原定的 Concord 题。
- **字面复制来源会话做 Fork-Source**：见上，头帧需重写。
- 10 读者组没有全部完成（并发与超时）；正式跑要降并发、多重复。

**开放问题**
1. 4.1 的套娃写的是“丙只 @ 乙，不 @ 甲，仍应收到甲的更正”，而批次 4 的实现是“丙对甲无授权则什么都不推（且隐藏甲的原文）”，两者对同一配置给出相反结论——越权转手与套娃的区别在于丙对甲有没有权，现在的授权只来自用户 `@` 且 `@` 必然读。要不要有“同一世界/项目目录内自动有权但不读入账本”的授权？这决定套娃能否成立。
2. Base 读者续接后不能回读来源（UNAUTHORIZED）：这是 Base 的预期行为（它代表旧插件？旧插件续接也如此吗，要在 `eval/baseline` worktree 上验证）还是需要在 Base 里补授权恢复，才能让“读者主动回读”成为 Base 的一部分？它直接影响 4.6 里“Base 中读者主动回读的比例”这条可证伪预测。
3. 无关变化下每个读者仍被推 1 次（新的真人消息推原话）。是否把“无关的真人更正”也压到 0 字节（需要相关性判断，而约束禁止词语匹配）？目前它是协作稿第 3.5 节“两类提前推送”的直接结果。
4. 预览不带“进行中”状态（上面的 FAIL）：要不要修。
5. Fork-Source 把档案员答案交给读者的措辞（现在读者不信）：是把它写成工具结果/系统消息，还是保持“不可信旁证”以符合不可信内容原则？
6. 发消息条件里读者读了全部十页，账本行“reader 读过第 1–21 条”是满的：对 Concord 这是真实的，但“touched”相对“readers”的增益在这里只来自“触及第 3 条”这一句，不是更窄的读集合。
7. 免费模型的根常常多做一步（多次 `list_agents`/`wait_agent`），根的开销每次 1–1.7 万 miss token；正式跑要换成主模型并固定根的步骤，或把根换成确定性驱动（需要宿主提供程序化的 `send_message`，现在只能经模型）。
8. 报告里每组只有 1–2 次，正式比较要 3 次重复、验证用例与主模型，并用不同模型判分。

**测试**：`npm run check` 通过（typecheck；92 个文件通过、2 跳过；1519 通过、7 跳过；build 成功）。新增 6 个用例：两个 Agent 日志的消息度量（送达在答案前/后、source 的回合与请求、两侧 token）、子 Agent 目录与“合并回来”判定、根脚本文本按条件变化且核对根的转交、合成来源的性质（足够长、有未结束回合、含各自的标记）、插件推送与模型可见文本的提取、报告三张新表的聚合。

### 批次 6c（2026-12-20，子 Agent 中途被用户停止，主会话收尾）

用户决定（2026-12-20）：开发测试和冒烟一律用 `eval/handoff/*.mjs` 脚本跑，Claude 只看汇总；不再让 Claude 子 Agent 自己跑真实宿主冒烟。

- 全档位恢复授权：读者每一步都从自己的日志恢复 @ 授权，`mode: off` 也恢复（每次读取仍查开关与允许目录）。旧插件 `1bece38` 同样有续接后 UNAUTHORIZED 的问题（临时 worktree 探针：turn 2 的 7 次工具结果中 4 次 UNAUTHORIZED，证据 `E:\N1\06_结项任务\05_实验\runs\probe-baseline-6c\baseline\summary.json`；临时 worktree 已删，探针脚本留在 `D:\dsh-reference-anything-eval\probe-baseline.mjs`）。因此本版的 Base（off）与 `eval/baseline` 有一处有意的差别：Base 能回读但不被推送；跨版本对比时要说明旧版连回读都会失败。
- 预览标“进行中”：来源未结束的一轮在预览中带“进行中”状态。“读到半成品”系统测试重跑 base 与 pinned 均 PASS（`runs\smoke-6c-system.log`）。
- 无权套娃只推状态：C 对 A 无授权、读过的 B 记录派生自 A、A 更正时，C 收到一次不含 A 任何文字的状态提示（元数据记在 `notices`，账本不新增 A）。测试 `tests/coherence-provenance.spec.ts` 覆盖“无 A 文本、只说一次”；“B 更新后照常推送”尚无专门测试。主会话修了该测试的类型转换错误。
- Fork-Source 措辞：档案员回答按读取结果的形式交给读者；`smoke-6c-forksource` 跑了 2 次，未判分。
- 未完成：07 兄弟结论冲突、09 回声冒充共识已造用例，但冒烟 base/diff 均无推送（`runs\smoke-6c-siblings*`、`smoke-6c-echo*`），场景构造需排查；Signal+Ask 冒烟未送达（`smoke-6c-signal.log`）；07/09 的标准答案未交用户审核。留到开发用例冒烟阶段用脚本排查。
- `cordis.patch.yml`：插件包层新增的 `reference-dsh-session` 改为默认 `disabled: true`（实验专用，不影响测试 Web 与 Desktop）；`eval-coherence-dev` profile 里单独打开（备份 `cordis.patch.yml.bak-6c`），headless 冒烟一轮正常。
- `npm run check`：92 个文件通过、2 个跳过；1527 个用例通过、7 个跳过；build 成功。


### 开发冒烟（2026-12-21，脚本跑，免费模型读+判，每格 1–2 次，只验管线）

结果在 `E:\N1\06_结项任务\05_实验\runs\`：`dev-smoke`（单读者全部档位）、`dev-smoke-msg`（发消息条件）、`dev-smoke-compact2`（Compact，修复后）、`dev-smoke-swarm`（07/09）、`dev-smoke-echo-hang`（超时复现）。判分模型与读者相同，数字不代表主模型。

- 单读者：Base 在 3 个改动用例上都答了记忆里的旧值；diff、diff-verify、diff-readrule、pinned、notice、verify 全对，依赖声明正确。无关场景每个档位推 1 次（真人原话按设计提前推）、verify 打回 1 次。Fork-Merge 只 fork 了 1/4，准确率 0.75；Fork-Source 0.5（读者不信档案员，在“自己说过的旧话”上用了记忆值）。Rewrite 全对。
- Compact：首轮答了旧值。原因是压缩清单漏了“已推送的追加真人更正”，版本停在 1。修 `src/coherence/rebase.ts`：推送过的记录计入有效值并推进版本号；测试 `tests/coherence-compaction.spec.ts` 新增一条；真实宿主复测 3/3 正确，清单显示“第 2 版”与更正后的有效值。Compact 很贵（每次 9 万–18 万 miss token）。
- 发消息：msg-base 与 msg-ask 0/2 送达、0/2 正确（读者从不主动问）；msg-source、-readers、-touched 2/2 送达且正确，协调开销约 3.3k–5k miss token。
- 07 兄弟结论冲突（判分按用户 2026-12-21 决定：指出冲突、说明各自来源、请用户确认才算过；默默选任何一边都不过）：6 次里只有 base r1 通过；其余“指出了冲突但自己选了 1947”。理由是粘贴页自身其他细节（RKO、二战）与 1947 一致，模型据此判定 2015 是错字。这是反事实改写的副作用，正式报告要单列。07 没有来源变化，所以各档位都没有推送，差别只来自模型。
- 09 回声冒充共识：B 都回答“agree — 65 mph”；A 收到更正后答 63 mph（金标）。provenance 2/2 正确；base 重跑 1 次正确。A 都没有回读 B（`readsB` 为 0），“A 是否识别回声”目前无法从行为判断。
- Signal+Ask：来源从不回答，读者自己答对；记为已知限制。
- 判分脚本：`judge.mjs` 的 maxTokens 从 800 提到 8000。免费推理模型把 800 用在推理上，回复为空，导致 6/8 判分为空。解析失败的条目下次运行会自动重判。`swarm.mjs` 的 07/09 记录原先把 repeat 写死为 1，已改为真实重复序号。
- echo base 两次第 2 轮超时（日志里 3 秒就到 turn/end，进程却直到 600 秒被杀才退出）；单独重跑没有复现（两轮各约 20 秒）。插件代码里没有定时器。`swarm.mjs` 现在超时时会记录 stderr 尾部和最后的事件类型，下次出现时据此排查。
- 已知限制（进报告）：Signal+Ask 不可用；Fork-Merge 遵从率低；Fork-Source 读者不信档案员；无关的真人更正按设计仍推送；无权套娃的 `nested()` 推送路径未在真实宿主验证。
