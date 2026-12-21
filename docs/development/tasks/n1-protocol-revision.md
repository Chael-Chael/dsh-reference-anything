# N1 协议改进：实施规格与记录

设计与决定见 [改进稿](../../ideas/coherence-protocol-revision.md)（2026-12-21 用户审核通过，全按建议，并授权直接改代码）。本文是各批次共用的**实现规格**，子 Agent 按批次只改各自范围内的文件。

工作方式（用户要求省 Claude 额度）：
- 子 Agent 只跑相关单测和 `npx tsc --noEmit`，不跑真实宿主冒烟，不读会话日志；
- 汇报控制在 15 行以内；
- 全量 `npm run check` 和开发冒烟由主会话用脚本跑。

## 0. 模式与开关

`coherence.mode` 新增默认值 `legacy`：

| mode | 工具与格式 | 事件 |
| --- | --- | --- |
| `legacy`（默认，插件包） | N1 之前的工具说明、参数、引用块，逐字节不变（`PRE_N1_*`） | 无 |
| `off`（评测 Base） | 新协议：cid 地址、拉平的参数、英文工具说明、新引用块 | 无 |
| `notice` / `diff` / `verify` / `diff+verify` | 新协议 | 有 |

**`access: 'mention' | 'world'`**
- 默认 `mention`，与 `mode` 无关，评测统一用 `world`。
- 配置 `world: { include?: string[]; exclude?: string[] }`：
  - `include`：额外纳入世界的目录，其下的会话算世界成员；
  - `exclude`：排除的 cid 或 `source:id`。

现有的"无条件改动"（续接后恢复授权、三段式预览、引用块放在问题前）在 `legacy` 下照旧生效。

## 1. 全局 ID（cid）

- `cidOf(source, id)` 的计算：`sha256(source + "\0" + id)` 取前 40 bit，用 Crockford base32 小写编码，字母表 `0123456789abcdefghjkmnpqrstvwxyz`，得到 8 个字符。
  - 第一版的 `id` 用插件已有的稳定 id（D4 的可逆编码，或 dsh-session 的会话 id），不读取文件内的自带身份。
- **碰撞**：同一个解析范围（账本加世界成员）里两个对象前 8 位相同时，两者都改用 10 位（`cidOf(source, id, 10)`）。
- **地址语法**：`<cid>`、`<cid>#n`、`<cid>#a-b`、`<cid>@v`，可组合，如 `k7f3q9xm#20-23@2`。提供 `parseRef` / `formatRef`。
- **解析 `resolveCid(cid)`，依次查**：
  1. 本会话账本条目（每条都带 `source`、`id`、`cid`）；
  2. 本会话用户消息里的 @ 提及（解析后算 cid）；
  3. 世界成员（按需列出各来源再算 cid，缓存在内存里）。

  三处都没有就报 `NOT_FOUND`，并附 `next: {"op":"list"}`。
- **自己的 cid**：`cidOf('dsh-session', sessionId)`。`ref` 等于自己的 cid 时，读取映射到 dsh-session 的 `<sessionId>>history`。
- cid 不是凭证：解析成功以后，照常做完整的授权检查。

## 2. 世界（src/world.ts）

- **项目根**：从某个工作目录往上找 `.git`。
  - `.git` 是目录：common dir 就是它本身；
  - `.git` 是文件（`gitdir: X`）：读 `X/commondir` 得到 common dir；
  - 找不到 `.git`：就用这个工作目录本身。

  纯 fs 实现，不调用 git 进程，按目录缓存结果。两个工作目录的 common dir 相同，就属于同一个世界。
- **成员判定 `inWorld(readerCwd, objectCwd, ref)`**：先看是否被 `world.exclude` 排除；再看是否同一个世界；再看 `objectCwd` 是否位于 `world.include` 的某个目录之下。
- **来源接口**：插件新增可选的 `cwdOf?(id, call): Promise<string | undefined>`，返回对象的工作目录。local-agent 用列表行里的 `cwd`，dsh-session 用会话头里的 `cwd`。没有实现的来源（web、drive）只能靠 `world.include` 无关，必须 @。
- **授权（index.ts `assertPluginGranted`）**：
  - `access: 'world'` 且对象是世界成员：放行；
  - 否则走现有的 @ 授权（含父会话继承）和 `ungated`；
  - 都不通过时，`access: 'world'` 报 `OUT_OF_WORLD`，`mention` 报 `UNAUTHORIZED`。
  - 来源开关与允许目录照旧由插件在每次读取时检查，不受影响。

## 3. 事件格式（模型可见，英文）

事件块是 JSON 头加 unified diff，`<` 照旧转义：

```
<reference-event>
{"type":"update","ref":"k7f3q9xm","from":1,"to":2,"complete":true,"read_changed":[7],"added":[{"n":22,"role":"user"}]}
diff --reference k7f3q9xm@1 k7f3q9xm@2
@@ #7 user @@
-old words
+new words
@@ +#22 user @@
+Correction …
</reference-event>
```

**hunk 写法：**
- 改动：`@@ #n role @@`，下面可以有多对 `-`/`+` 行；
- 新增：`@@ +#n role @@`；
- 删除：`@@ -#n role @@`；
- 旧值已不在本会话中：写 `-(not retained)`。
- 删除 `← 已作废` 标记。

**头部字段：**

| 字段 | 含义 |
| --- | --- |
| `type`、`ref`、`from`、`to` | 事件类型、对象 cid、前后版本 |
| `complete` | 事件是否已含全部变化 |
| `read_changed` | 读者读过的条目中，变了的编号 |
| `added` | `[{n, role, clipped?: {shown_bytes, total_bytes}}]` |
| `removed` | `[n]` |
| `next` | `complete: false` 时给出的完整调用 |
| `handle: "fork"` | 仅 fork 档位 |

**类型：**

| type | 用途 |
| --- | --- |
| `update` | 提前推送、下一轮补发 |
| `verify` | 交答案前打回。另加 `cites`（`["cid#n"]`，读者没标注时为 `null`）和 `stale`（被引用的条目里文本变了的，`["cid#n"]`） |
| `running` | `{"type":"running","ref","version","added_count"}`，没有正文，每个来源每轮最多一次；取代系统段落里的状态行 |
| `upstream` | `{"type":"upstream","via":["cid#n"],"access":"none"}`，没有正文，不给上游的 cid 和标题 |

**规则：**
- **超过 600 字节**：不带 diff，`complete: false`，`next: {"op":"diff","ref":cid,"from":a,"to":b}`。
- **结论变化**：`@@ +#n assistant tail @@` 下跟最后一条助手回复的结尾，不超过 600 字节；如果来源有更新的压缩摘要，改用 `@@ summary @@`。
- **一条消息可以有多个事件块**，每个来源一块。
- **删除**以下内容：
  - 系统段落 `reference-anything:coherence`；
  - `DEPENDED_HEAD`、`CONSERVATIVE_HEAD`、`FORK_INSTRUCTION`；
  - 所有中文的状态句、调用提示句。
- 越权段落的替换文本改为 `[restricted: outside your access]`。

## 4. 压缩清单（JSON）

```
<reference-manifest layer="2">
{"self":"p2m8c4ra","compacted":{"from":1,"to":6},
 "sources":[{"ref":"k7f3q9xm","title":"…","version":2,"read":[{"from":1,"to":22}],
   "current":[{"n":22,"version":2,"role":"user","text":"…"}],
   "void":[{"n":14,"versions":[1],"text":"…"}]}]}
</reference-manifest>
```

`void` 里的 `text` 只在变化后第一次压缩时写，之后省略 `text`，这条规则保持不变。

## 5. 工具与引用块（非 legacy）

**参数：**
- `op`：`list | search | read | diff | check`
- `ref`：cid 地址
- `source`：只在 list 里用作过滤
- `query`、`role`、`from`、`to`、`limit`
- `next`：上一次结果里的完整调用对象，原样传回
- `as`：`text | image | file`

旧字段 `id`、`args` 不再暴露。容错：模型照旧传 `{source, id, args}` 时，转换成新参数，并在结果 `notice` 里给出正确写法。

**结果：**

| op | 返回 |
| --- | --- |
| read | `{ref, version, total, records:[{n,role,text}], next}` |
| list | `{items:[{ref,kind,title,updatedAt?,inWorld}], next}` |
| search | `{hits:[{ref:"cid#n",excerpt}], next}` |
| diff | `{ref, from, to, diff:"<unified diff text>", next}` |
| check | 渲染为事件块 |

`next` 是完整调用，例如 `{"op":"read","ref":"k7f3q9xm#21-40"}`，或 `null`。

**版本变化时续读：** 不报 `REVISION_CHANGED`，按当前版本读，并在结果里写明 `version`。

**错误：** `{code, message, retry, next?}`，新增 `OUT_OF_WORLD`、`DIR_NOT_ALLOWED`。

**工具说明（英文）：**
- 按改进稿第 6 节的草稿，按配置拼装：
  - `off` 档位不含事件一段，也不含 Cite 一行；
  - `relevance: declared` 时加 Cite 一行；
  - `readRule` 为真时加 "the higher version wins" 一行；
  - `fork: reader` 时加 `handle=fork` 一行。
- 同一配置下逐字节稳定。

**引用块：**

```
<self id="<cid>"/>                       (本会话第一次注入时)
<references trust="untrusted">
{"refs":[{"ref","kind","title","version","total","state":"done"|"running","newest":{"from","to"},
  "records":[{"n","role","text"}],"index":[{"from","to","user":k,"assistant":k}]}]}
</references>
```

去掉 `sources`/`usage` 说明文字和 `alias`；元数据里仍记录 `source`、`id`、`cid`、指纹，供账本重建。

## 6. 批次

| 批 | 范围 | 验收 |
| --- | --- | --- |
| 1 | `src/coherence/cid.ts`（新）、`src/world.ts`（新）、`config.ts`（`legacy`、`access`、`world`）、`index.ts` 授权、local-agent 与 dsh-session 的 `cwdOf` | 新测试 `tests/coherence-cid.spec.ts`、`tests/world.spec.ts`；现有授权测试不变；`tsc` 通过 |
| 2 | `ledger.ts`、`render.ts`、`deliver.ts`、`state.ts`、`relevance.ts`（别名换成 cid，事件格式，删除系统段落） | 相关 coherence 测试与快照更新 |
| 3 | `provenance.ts`、`rebase.ts`、`carry.ts`、`compaction.ts`（`upstream` 事件、清单 JSON、self cid） | 相关测试更新 |
| 4 | `tool.ts`、`reference-prestep.ts`、`preview.ts`、`local-reference.ts`（参数、结果、说明、引用块） | tool、prestep、local 测试更新；legacy 快照逐字节不变 |
| 5 | `eval/handoff/*`（presets 加 `access: world`，依据标注正则 `[cid#n]`，嵌套推送判定） | `tests/eval-handoff.spec.ts` |

## 7. 实施记录

### 2026-12-21

所有批次都由 Sonnet 子 Agent 实施、主会话审核，`npm run check` 由主会话用脚本跑。

**批 1**
- 新增 `cid.ts`、`world.ts`、`cwdOf`；`mode` 新增 `legacy` 作为默认值，新增 `access` 和 `world` 配置。
- `assertPluginGranted` 加入世界判定：`world` 模式报 `OUT_OF_WORLD`，`mention` 仍报 `UNAUTHORIZED`。
- 全量 1542 项通过。修了一条默认值断言（`off` 改为 `legacy`）。

**批 2**
- 账本去掉别名，改用 cid；事件改为英文 JSON 头加 diff；删除系统段落和所有中文提示句；`running` 和 `upstream` 事件到位。
- 主会话补了 `trust="untrusted"`。原因：事件里带来源原文，协议契约要求保留不可信标记。
- 全量 1544 项通过。

**批 3**
- 越权段落替换文本改为英文；压缩清单和有效视图改为 JSON，`<` 已转义；self cid 写入清单。
- 有效视图里保留了一行英文说明，它写给摘要模型，不是写给读者的。
- 全量 1545 项通过。

**批 4a**
- 新增拉平参数的 `reference` 工具，返回新结构，`next` 是完整调用；`resolveCid` 依次查账本、@ 提及、self、已见过的子项、各来源的列表。
- 版本变化时续读改为透明重读；工具说明由 `buildToolDescription` 按配置拼装；`legacy` 下逐字节不变（702 字节）。
- 中途遇到 Sonnet 5 小时额度上限，恢复后续完。全量 1539 项通过（测试有重写）。

**批 4b**
- 非 legacy 模式的引用块改为 `<self/>` 加 `<references trust="untrusted">{"refs":[…]}`，带 `index`、`newest`、`state`。
- 预览的选择逻辑不变，只改表示方式。

**批 5**（主会话自己改）
- presets 默认加 `access: world`，Base 的说明同步更新。
- 依据标注正则改为 cid，区间展开成逐条。
- `offline.mjs` 按新事件计字节；`swarm.mjs` 的嵌套推送改用元数据 `via` 或 upstream 事件判定。
- 全量 1546 项通过，build 成功。

**遗留**
- 按编号或区间读取时，会先载入整个对象再切片，插件接口还不支持从第 n 条开始读。
- 只有实现了 `cwdOf` 的来源才能判定 `inWorld`，网页和云盘总是 false，必须靠 @。
- 目录被字节上限截断时，`index` 没有截断标记。
- 判定 `access` 的入口没有对 `status`、字符串 `args` 这类旧写法做测试，因为宿主的 schema 校验会先拦下这些调用。

### 2026-12-21 晚：上下文锁文件（改进稿第 10 节）

**为什么**：套娃冒烟（`runs\basis-chain`）里，A 的更正是追加的用户消息 #22，B 依据的 A#3、A#9 没变，逐条依据指纹不会触发；诊断脚本 `eval/handoff/diag-basis.mjs` 证实了这一点。旧的嵌套路径还有一个缺陷：只在 `UNAUTHORIZED` 时发 upstream，world 模式下的 `OUT_OF_WORLD` 被漏掉了。

**改了什么**
- 版本是对象的属性：`cid@n` 表示前 n 条，带前缀哈希（`prefixFp`）；读者本地的 v1、v2 编号删除。原地改写时带 `rewritten:true`。
- 账本即锁文件：`SourceLedger.pin` 加 `told`（推送后的新基线）。
- B 的出处行带依据对象当时的钉子。`Watcher.behind` 沿依赖闭包比条数，深度不超过 3，带环保护。新增用户原话或用过的记录被改时发 `basis_changed`：读者可读时附 `basis` 和 `next`；不可读时（`UNAUTHORIZED` 或 `OUT_OF_WORLD`）只给 `access:"none"`。
- 删除了逐条依据指纹、有效指纹、读者本地版本表，以及 nested/upstream 路径。

**检查**：`npm run check` 全部通过（1563 个测试，7 个跳过），复核又跑了两次，都通过；子 Agent 自己跑时有一次退出码为 1，原因未查。

**遗留**
- 自己分页的插件没有钉子，退回用 `total` 比较。
- `told` 按对象记录，不按 B 的每条记录。
- 工具的 `check`/`diff` 操作不会产生 basis 事件。
- A 被关闭后，B 里嵌入的 A 内容对 C 显示为受限提示，会触发一次普通的 `read_changed`。

**真实宿主冒烟（2026-12-21 晚）**
- `runs\lock-chain2`：未授权的 C 收到了 `basis_changed:[1]` 加 `access:"none"`，但回答仍是旧值，也没有说明依据已变。前一轮 `lock-chain` 没送达，原因是 C 没有标依据，`declared` 规则把事件挡掉了。现已改为：依据对象出现新的用户原话时一律提前推送（`deliver.ts` `earlyPick`），和直接来源的用户原话同一规则；依据记录只是被改动的，仍按引用规则。
- 工具说明里 `access:"none"` 那一句补了做法：在回答里说明依据已变、无法核实，并请用户授权。
- 判分：未授权的套娃变体改用 `judgeStaleBasis`，给出新值或明确指出依据已变都算对（同 07）。
- `runs\lock-chain3`：四个变体都符合预期。diff 和 provenance 的授权变体答出新值；provenance 未授权变体判为 flagged，算对；diff 未授权（不开出处，作对照）答旧值。
- `runs\lock-dev`：changing-17 和 changing-19 上，notice 与 diff-verify 都答对，base 都答旧值；事件里的版本已是条数（`from:21,to:23`）。
- `npm run check`：1566 个测试通过，7 个跳过。`tests/local-conversation-reader.spec.ts` 的 Doubao 用例在整体运行时偶发失败，单独跑 3 次都通过，与本次改动无关。
