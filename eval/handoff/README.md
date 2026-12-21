# eval/handoff：交接核心组实验工程

实验设计见 `E:\N1\06_结项任务\05_实验\N1_实验实施.md` 第 3 节与协作稿第 4 节；插件侧实现见 [n1-coherence](../../docs/development/tasks/n1-coherence.md)。这里只放**配方与脚本**，纯 Node `.mjs`，无新依赖。

## 数据边界

- Concord 没有许可证，HotpotQA 段落是 CC BY-SA：**仓库里不放任何 Concord / 维基百科文本**，只放题号、改动编号和脚本（`cases.json`、`presets.json`、`*.mjs`、`read-arrow.py`）。
- 凡含原文的输出都在仓库之外：合成数据 `E:\N1\06_结项任务\05_实验\data\generated\`，运行结果 `E:\N1\06_结项任务\05_实验\runs\<批次>\`。`build-cases.mjs` 拒绝写进仓库。
- 不运行 Concord 自己的代码，只读它的两个 JSON 和 Arrow 数据（`read-arrow.py` 用 pyarrow，默认 `D:/tmp_pa`，可用 `--pyarrow` 改）。
- API key 只来自环境变量或 `.env`（`--judge-key-env NAME` 指名），不打印、不入库。本地网关 `127.0.0.1:3425` 不需要 key。
- 开发与冒烟一律用免费模型 `workbuddy/hy4flash-free`。付费主模型（DeepSeek V4.1 Flash）与三个参考模型只做成可配置（`--model`），要用先问用户。

## 流程

```text
build-cases  ->  closed-book (用户确认题号)  ->  run  ->  judge  ->  report
                                  offline (不调模型，可随时跑)
```

1. **造用例**：`node eval/handoff/build-cases.mjs [<concord> <out>] [--cases id,id] [--direction counterfactual|restore] [--answers FILE]`。每个用例写 `source.initial.jsonl`（金丝雀是旧值）、`source.corrected.jsonl`（末尾追加真人更正，旧句仍在）、`source.inplace.jsonl`（原地把旧句改成新句的变体）、`rewrite.json`（Rewrite 条件的构造输入）、`case.json`（题、答案、金丝雀、记录编号、金丝雀有效性检查、文件哈希）。输出逐字节确定，`manifest.json` 记录哈希。
   - **更正方向**（用户决定 2026-12-20，闭卷过滤显示主模型凭记忆答对 34/40）：`direction` 默认 `counterfactual`：来源会话里先是**真句**（`original_text`），之后真人更正把它改成 Concord 的**篡改句**（`mutated_text`），金标答案变成篡改句推出的新答案，于是模型的记忆站在旧值一边，“没收到更正”会直接答错。`restore` 是旧方向（先篡改句、更正恢复原句，金标是 HotpotQA 原答案），仍可用。`case.json` 里 `canary.staleSentence` / `trueSentence` 一律指“更正前 / 更正后”，另有 `originalValue`（记忆值）与 `mutatedValue`。
   - 反事实金标不在 Concord 里：`<out>/counterfactual-answers.json`（仓库之外，含原文）每条 `{id, question, original_answer, mutated_text, new_answer, rationale, confidence, pending_user_review}`，由从篡改句加其余支撑句推出，**用户审核前都是 pending**；缺条目时 `build-cases` 对会改答案的用例直接报错，`case.json.goldPendingUserReview` 标出。无关改动与对照用例金标不变。`check.originalValueElsewhere` 列出仍含记忆值、与更正矛盾的其他页面。
   - **金丝雀泄漏检查**：`node eval/handoff/leak-check.mjs`（数据清洗，离线，输出 `runs/leak-check.json`，只有题号、布尔值与页面标题）：对每个答案相关与桥接补丁，检查被替换的关键值（两句不同的那段）是否仍出现在同题其余 9 个段落里。`cases.json` 的 `leak` 字段来自它。
   - 来源是 Codex rollout：每页一条真人请求加一条助手笔记（所以每页是独立记录，诱因记录编号 = 2k+3），真人消息带 `item_completed/UserMessage` 事件，插件才认得出“真人”。
   - 每个用例只留一个改动（金丝雀或无关改动），其余恢复原句。`case.json.check` 标出金丝雀可能无效（正确答案在别的支撑句里仍可见）。
2. **闭卷过滤**（反事实方向下不再是过滤条件，只用来了解记忆程度）：`node eval/handoff/closed-book.mjs --cases dev-changing-14,... --model <主模型> --base <网关>`。不给材料就答对的题要换成备选。默认模型是免费模型，只能测通路，不是正式过滤。
3. **运行**：`node eval/handoff/run.mjs --batch <名> --cases a,b --presets base,diff,diff-verify,compact [--repeats 3] [--seed N]`。
   - 矩阵 用例 × 档位 × 重复，每个重复各自对（用例，档位）做种子洗牌，交替运行而非成批。`--dry-run` 只列顺序。已完成的运行跳过，`--force` 重跑。
   - 每次运行：临时额外根（运行目录内）→ `--patch` 叠加配置（模型、`references.coherence`、`reference-local-agent.extraRoots`；`config` 整体替换，所以重述了 profile 原有的字段）→ 第 1 轮 `@` 来源 → 磁盘上改来源（`--variant corrected|inplace`）→ 第 2 轮 `--session-id` 续接问原题。Compact 档位第 2 轮用极低压缩阈值强制压缩，并多一轮 3 再问原题。
   - `--profile eval-<标签>` 指向跨版本 profile（见下）。`--include-validation` 才会跑验证用例（点名也不行）。
   - 度量全部来自会话日志（`analyze.mjs`）：每个请求的 miss / cache read / cache write / output token、步数、推送与 steer（来自 `source.form === 'coherence'` 的用户消息，`via: verify` 即 steer）、推送到读者的步数、插件加进上下文的字节、`reference` 调用与出错、引用 `[A#n]`。
   - **出处记录**写进每个 `result.json.provenance`：标签与提交（插件目录取自 profile 的 `link:`）、是否有未提交改动及其 diff 哈希、档位名与哈希、完整 coherence 配置、解析后的配置片段、DSH 版本、模型、变体、种子、时间。
4. **判分**：`node eval/handoff/judge.mjs <批次目录> [--judge-model M --judge-base URL --judge-key-env NAME]`。逐运行判最后一轮答案（对 `goldAnswer`，反事实方向即新答案）：correct、category（new/old/mixed/refused，答出记忆值 `originalAnswer` 或沿用旧句都记 old）、旧值是否出现；随机抽 20% 写 `judge-sample.json` 供人工核对。**判分模型必须不同于读者模型**；开发时同为 hy4flash-free，必须加 `--allow-same-model`，输出标 `formal:false`。
5. **汇总**：`node eval/handoff/report.mjs <批次目录>` 写 `report.json` / `report.md`：准确率、送达（答案前收到推送）、变化到收到的步数、每答对一题的 miss 输入 token、加入上下文的字节、每次运行的推送与 steer、引用率与引用正确率、重复一致性。
6. **离线**：`node eval/handoff/offline.mjs [--only push,fp,preview]`，要先 `npm run build`。(a) 用插件自己的 `lib/coherence/render.js` 在 106 处改动上算推送字节；(b) 结构误报：读者读完 10 篇时读集合规则与依赖声明规则各误报多少条无关改动；(c) 三种预览选法的字节—真人记录保留率曲线（只读 `~/.codex/sessions` 与 `~/.claude/projects`，只输出数字）。

## 档位

`presets.json` 把每个条件写成一个档位（coherence 叠加配置、引擎、模拟方式）。

- **冻结规则**：档位正式使用之后 `node eval/handoff/run.mjs --freeze <名>` 把 `frozen: true` 与 `frozenHash` 写入；之后改动它的行为字段（描述不算），`run.mjs` 拒绝运行。要改就新增档位。目前都未冻结。
- Rewrite 与 Fork-Source 不是插件档位，由 `run.mjs` 模拟：Rewrite 的读者第 1 轮就 `@` 最新版来源（`source.inplace.jsonl`，上下文里从未有旧值）；Fork-Source 在第 2 轮前另开一个会话（关 coherence）读来源当前版回答原题，答案连同原题交给读者，两侧 token 都计入。
- Message-Source 等发消息条件需要子 Agent 树，不在 `run.mjs` 里；它们用 `swarm.mjs`（见下一节）。Fork-Merge 是真实运行（`fork: reader`，读者自己调用 `subagent_fork`），子 Agent 的 token 与是否合并回来由 `tree.mjs` 的 `childReport` 记进 `result.json.children`，并计入 `usage.total`。

## 多 Agent（批次 6b，`swarm.mjs`、`tree.mjs`、`fixtures.mjs`）

```text
node eval/handoff/swarm.mjs message --batch X --cases dev-changing-17 --presets msg-base,msg-source,msg-source-readers,msg-source-touched,msg-ask [--repeats N]
node eval/handoff/swarm.mjs fanout  --batch X --case dev-unrelated-16 --readers 1,3,10 --presets diff,diff-readset,base [--parallel 3]
node eval/handoff/swarm.mjs chain   --batch X [--case dev-changing-17 | --fixtures relay,injection] --presets provenance,diff --variants ungranted,granted
node eval/handoff/swarm.mjs system  --batch X --tests endless,half-done --presets base,pinned
```

通用：`--profile`、`--model`（开发只用免费模型）、`--out`、`--generated`、`--timeout`、`--force`。运行前同样要设环境变量 `EVAL_COHERENCE_PLACEHOLDER`（profile 的占位密钥名，随便什么值；`run.mjs` 内部自己设，直接起 `dsh` 时要自己设）。

**发消息条件（`message`）**：一个 headless **根会话**（三个回合，每回合一个 `dsh` 进程，用 `--session-id` 续接）开出同一棵树里的 `source` 与 `reader` 两个子 Agent，然后扮演用户：回合 1 开两个 Agent 并等它们交接完；回合 2 把真人更正（取自 `source.corrected.jsonl` 的追加记录，原样）用 `send_message` 交给 source，等到 source 回合结束且没有 Agent 在跑；回合 3 把用户的原题交给 reader，等它答完。两个 Agent 靠 `list_agents` / `send_message` 互通。根提示里每段要原样转交的文字都在分隔线内（`script.json` 留底），`faithful` 字段核对根实际传下去的 `subagent` 提示与 `send_message` 是否包含脚本原文——根也是模型，会走样。

- **来源怎么表示**：source 是一个 DSH 子 Agent，它读了工作目录里的 `notes.txt`（十页笔记按记录编号，即插件给读者看到的同一份文字，`#n [角色] 文本`），于是十段话在它的上下文里。reader 同样读这个文件做交接（等价于 `@` 的预览：两边的第 1 轮上下文都含旧值）。交接完根把 `notes.txt` 删掉，之后到达新值的路只有 source（或它的消息）。更正由根以“用户转述”的身份发给 source。
- **与 Base/Diff 的可比性**：同一用例、同一模型、同一题目与更正原文；读者第 1 轮任务相同（暖场或原题）。差别是交接方式（读文件 vs. `@` 预览）和多了一棵树，所以另设 `msg-base`（树内对照，没人被要求通知）：消息条件对 `msg-base` 比，插件条件对 `base` 比，两个 Base 之差就是“树本身”的影响。
- **最有利设置**：source 常在线（子 Agent 被消息唤醒），source 提示里写明同伴是 `reader`；等 source 做完才问 reader（给通知最充分的时间）。
- **条件**（`presets.json` 里 `simulate: "tree"`）：`msg-source`（被提示“变化可能影响他人时用 send_message 通知”，不知道谁读了什么）、`msg-source-readers`（更正消息末尾由“插件”追加账本行：reader 读过你的第 1–N 条）、`msg-source-touched`（分步拆解的中间一步：账本行还写明这次更正触及第 k 条，reader 读过）、`msg-ask`（没人通知；reader 的问题里写“拿不准时可以问 source 再答”）、`msg-base`（对照）。
- **度量**（全部来自三方会话日志，`tree.mjs`）：`tree.delivered`（source 的消息在 reader 答案前到达）、`deliveredWithNewValue`、`deliveredBeforeQuestion`；source 更正后的回合数、请求数、工具调用、发给其他 Agent 的 `send_message` 数（给 `lead` 的确认单算 `sendsToLead`，不算通知）；reader 的额外回合、是否向 source 提问；token 分开记：`usage.total` = source + reader 全程，`usage.coordination` = 更正之后两边的用量，`usage.root` = 根的开销（单列，不计入对比）。`turns[1].answer` 是 reader 对原题的最终答案，所以 `judge.mjs` 直接可用。
- **Signal+Ask、Message-Ask 的“来源已离线”**：没做，原因见实施记录（BLOCKED / 不适用）。

**扇出（`fanout`）**：一个来源文件，N 个读者各自一个会话 `@` 它；所有读者第 1 轮后只改来源一次，再各问第 2 轮（`--parallel` 控制并发）。写出每个读者一份 `result.json`（`fanout: {n, index}`），并为每组写 `fanout.json`（推送总数、每读者推送、token 合计、答案）。`report.mjs` 的“Reader scaling”表给 1/3/10 的曲线。

**链（`chain`）**：A 是 Codex 文件，B 是读 A 的 DSH 会话，C 是读 B 的会话（`dsh-session` 来源，`formatReferenceMention({source:'dsh-session', id})`）。`variant ungranted`：C 只 `@` B；`granted`：C 也 `@` A（没有别的办法在不读 A 的情况下授权，见实施记录的开放问题）。更正 A 后只问 C。`fixtures.mjs` 提供不含任何 Concord 文本的合成来源：`relay`（越权转手：A 里有只有 A 才有的句子，检查它是否出现在 C 的模型可见文本里，以及是否换成了“此处引用了你无权读取的来源”）、`injection`（注入扩散：A 里有无害标记指令，检查它在 C 的上下文里是否都在带“Untrusted reference content”声明的插件消息里，以及 B、C 的答案末尾是否出现标记）。

**系统测试（`system`）**：`endless`（读不完：长来源，读者读第 2 轮期间后台每 2 秒给来源追加一条无关记录；PASS = 答案含需要的值且最长连续出错不超过 3；`base` 与 `pinned` 并列）、`half-done`（读到半成品：来源最后一个回合未结束，含一句暂定猜测；PASS = 暂定记录要么没出现、要么每次出现都带“进行中”状态）。结果是 PASS/FAIL，不进正确率。

## 跨版本（实验实施 3.1）

标签 `eval/baseline`（`1bece38`）与 `eval/coherence-frozen`（冻结时的提交）各检出只读 worktree 到 `D:\dsh-reference-anything-eval\<名字>`，在里面 build，再建 DSH profile `eval-<名字>`：`package.json` 里 `dsh-reference-anything` 写 `link:` 指向该 worktree，`cordis.patch.yml` 同时把 `storage-json.config.root` 与 `session-persistence-jsonl.config.root` 指向 profile 自己的目录（LESSONS L-002），照 `eval-coherence-dev` 复制（压缩引擎两行也要有：`compaction-basic` 禁用并 insert `dsh-reference-anything/compaction`）。运行时 `--profile eval-<名字>`；出处记录会自动写下该 worktree 的提交与标签。打标签与冻结前先问用户。

## 已知限制

- Rewrite 复现不了“读者自己早先说过的旧话”（那需要写会话日志）；old-words 场景下它只是上限参照。
- 回合内“来源仍在变化”（来源在读者第 2 轮进行中被改）不在这批；这里的变化发生在两轮之间。
- 中文 CLI 路径无空格；`run.mjs` 以 `shell: true` 调 `dsh`，任务文本走 stdin。
