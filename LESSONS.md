# 项目复盘账本

## L-069：重写对模型可见的协议格式前，先给旧实现留可运行的快照；反事实更正会被读者按常识拒绝

- 现象：12-21 引用协议改进（全局 ID、英文结构化事件）直接覆盖了未提交的 N1 旧格式代码，事后想用同一用例对比新旧格式，旧格式已无法再跑。`dev-oldwords-25` 推送完整送达（`complete:true`，带更正原文），notice/verify/diff-verify 的读者却明确判定更正“factually wrong”而不采用；更正值与世界常识冲突（球场与球队对应关系被改写）。
- 规则：动协议格式前先提交或打本地快照标签（提交前照例问用户），让旧格式能在只读 worktree 复跑；反事实用例的“答错”要先看读者是否收到并拒绝了更正，再归因到送达机制，报告里单列为效度威胁。
- 证据：`E:\N1\06_结项任务\05_实验\runs\dev-smoke-v2\`（`dev-oldwords-25` 各档位答案与推送记录）。
- 观察日期：2026-12-21，Seen 1。

## L-068：系统测试的泄漏判据要用“只有来源才有、问题不涉及”的句子；通知条数要排除发给根的确认

- 现象：越权转手测试第一版用被问的事实句判泄漏，B 自己的回答会复述这条事实，于是该转手被插件成功替换（`此处引用了你无权读取的来源`）的运行也判 FAIL；发消息条件里 source 回给 `lead` 的“已确认”被算成“通知了别人”，`msg-base` 看上去也在通知。
- 规则：泄漏判据取 A 独有、问题用不到的句子（`embedOnly`），被问事实的复述另记一列（`retoldByBInContext`，对应“转述算不算原内容”的待定问题）；通知数只数发给根以外的 Agent 的 `send_message`，发给 `lead` 的单列。
- 证据：`eval/handoff/fixtures.mjs` 的 `relaySource`、`tree.mjs` 的 `messageMetrics`；`E:\N1\06_结项任务\05_实验\runs\smoke-system-chain\`（首次与 `--force` 重跑）。
- 观察日期：2026-12-20，Seen 1。

## L-067：根会话驱动的子 Agent 树，根也是模型：脚本原文要核对，来源提示要禁止改文件

- 现象：`source` 被告知“把更正应用到你的笔记”，笔记文件已删，它花 22 个请求 glob/read/edit/write 找文件；根转交的提示也可能被改写。
- 规则：根每回合只做固定步骤，要原样转交的文字放在分隔线内并在日志里核对（`faithful`：根真正传下去的 `subagent` 提示与 `send_message` 是否包含脚本原文）；来源的笔记只在上下文里，提示里写明“不要编辑、创建或查找文件”。根的 token 单列为开销，不计入对比。
- 证据：`eval/handoff/swarm.mjs`（`messageScript`、`faithfulness`）；`runs\smoke-msg`（修正前）对 `runs\smoke-msg2`（修正后）。
- 观察日期：2026-12-20，Seen 1。

## L-066：DSH 子 Agent 的会话日志是根的兄弟目录，复制会话目录不能当 fork

- 规则：根日志在 `<桶>/session-<uuid>/`，每个子 Agent 在同桶的 `<childId>/`（裸 id，无前缀）；根的 `subagent/catalog` 列出子 Agent；根发的消息的 `senderSessionId` 带 `session-` 前缀，子 Agent 的不带。直接起 `dsh` 要设 profile 占位密钥的环境变量，否则 `MISSING_CREDENTIAL`。复制会话目录改名后 `--session-id` 报 `corrupt session log ... does not match header id`：头里写着会话 id，字面复制得重写头帧。
- 证据：`eval/handoff/tree.mjs`；`runs\probe-6b`。
- 观察日期：2026-12-20，Seen 1。

## L-065：`--patch` 叠加会整体替换条目的 `config`，不是深合并

- 现象：运行器的叠加只写了 `references.config.coherence` 与 `reference-local-agent.config.extraRoots`，`--dump-config` 里 `listLimit`、`agents`、`scope` 全没了。
- 规则：写叠加时重述该条目 profile 里原有的全部 `config` 字段；用 `dsh --profile P --patch X --dump-config` 核对解析结果。实验运行把解析后的片段写进出处记录。
- 观察日期：2026-12-20，Seen 1。

## L-064：宿主自带的包要写进可选 peerDependencies，插件目录里解析不到

- 现象：插件 import `@deepseek-ai/dsh-compaction-basic`，真机启动报 `ERR_MODULE_NOT_FOUND`，单测因为 vitest 别名而通过。
- 规则：宿主随包提供、插件目录没有的包，写进 `peerDependencies` 并在 `peerDependenciesMeta` 标 optional；宿主运行时解析会补上同一份。类型与宿主那份不兼容时，在 `src/*.d.ts` 里只声明用到的一小块。
- 观察日期：2026-12-20，Seen 1。

## L-063：压缩后 `deriveMessages()` 不再含旧读取，账本要从整个事件日志重建

- 规则：出现 `compaction/summary` 后，账本取整个日志的消息；压缩那一刻读者持有的内容放在摘要事件 `rawOutput` 的一个文本块里（日志专用，不进模型文本）。
- 观察日期：2026-12-20，Seen 1。

## L-062：会话日志是多帧 zstd，`zlib.zstdDecompressSync` 只解第一帧

- 规则：按魔数 `28 b5 2f fd` 切帧后逐帧解压（见 `.codex-tmp/coherence-smoke-compact/unpack.cjs`）。
- 观察日期：2026-12-20，Seen 1。

## L-061：只在推送路径里恢复授权，会让只核对的档位读不了来源；vendor/ 里不打补丁

- 状态：观察中。
- 规则：续接会话（新进程）后授权要在每一步开头从日志恢复，不能只在“提前推送”或“交答案前核对”的代码里顺带恢复，否则模型自己的 `reference` 调用先于我们的检查，会全部 UNAUTHORIZED。`vendor/` 是上游同步的，不在里面打补丁（下次 `vendor:sync` 会丢）：需要的结构信号在我们自己的层里重读文件得到（`sources/local-agent/human.ts`）。
- 原因：批次 4 把 `verify` 单档位放到真实宿主上跑，第 2 轮模型的 `reference read` 全被拒，它改用 glob 读源文件；而 `diff+verify` 档位因提前推送先恢复了授权，批次 3 的冒烟没暴露。
- 证据：`.codex-tmp/coherence-smoke-verify/`（修复前）、`.codex-tmp/coherence-smoke-verify2/`（修复后）；`src/coherence/deliver.ts` 的 `restoreGrants` 调用点；`tests/coherence-deliver.spec.ts`「resumed sessions」。
- 观察日期：2026-12-20，Seen 1。
- 晋升：未达到三个独立日期。

## L-060：工具结果的账本元数据放 `tool/result` 的 `meta`，结果值要是纯 JSON

- 状态：观察中。
- 规则：想给工具结果挂指纹等不给模型看的数据，用 `output.presentationMeta`（持久化为会话事件 `tool/result.meta`）；它只拿到 `(args, value)`，所以数据要能从结果值本身推出。不要给结果对象加不可枚举属性，也不要往结果里塞给模型看不到的字段（会进预算、会破坏逐字段断言）。DSH 在进入 `execute` 前按 schema 拒绝类型错误，想容忍的写法（如 `args` 给字符串）要先在 schema 里放开（`oneOf`）。
- 原因：批次 2 先用不可枚举属性传片段位置，被 DSH 以「value is not lossless JSON」拒绝；改塞可枚举隐藏字段又破坏了既有测试对结果键与字节预算的断言。
- 证据：`src/tool.ts` 的 `recordedReferences`、`src/coherence/state.ts` 的 `ledgerMessages`；`tests/coherence-tool.spec.ts`。
- 观察日期：2026-12-20，Seen 1。
- 晋升：未达到三个独立日期。

## L-059：推荐打分要用真实目录验收，不能只看自编评测集

- 状态：观察中。
- 规则：调推荐阈值时，评测集之外另留一组不参与调参的草稿，并在测试 Web 的真实目录上试；IDF 在小目录上会把常见词算成罕见词，需要「至少共享 2 个词」这类与目录大小无关的门槛。
- 原因：2026-11-29 合成评测集上「单个罕见英文词即可推荐」全对，但测试 Web 目录小，`codex`、`claude` 都被当成罕见词，`Claude Artifact 的交互形式` 推出了无关的「Claude Desktop 无法验证浏览器」。
- 证据：`tests/fixtures/suggest-eval.ts`、`tests/client-suggest.spec.ts`；checklist 第 7 项推荐 pill。
- 观察日期：2026-11-29，Seen 1。
- 验证：改为至少共享 2 个词后，测试 Web 上述误推消失。
- 晋升：未达到三个独立日期。

## L-058：DOM 投影选择器要跟随宿主结构升级复核

- 状态：观察中。
- 规则：用 CSS 替换宿主原生元素（如设置导航图标）时，选择器同时覆盖旧结构和当前宿主结构，并用 computed style 测试“确实隐藏”，不只断言 CSS 文本存在。
- 原因：宿主 0.2.2-rc.5 把设置导航图标包进 `span[aria-hidden]`，旧规则 `>svg:first-child` 失效，齿轮兜底图标与本插件 logo 并列（issue #17）；原测试只检查 CSS 字符串，未发现。
- 证据：`src/client/styles.ts` 设置图标规则；`tests/client-styles.spec.ts` issue #17 用例（旧 CSS 失败、新 CSS 通过）。
- 观察日期：2026-11-29，Seen 1。
- 晋升：未达到三个独立日期。

## L-057：门禁脚本要容忍嵌套仓库与慢启动

- 状态：观察中。
- 规则：用 `git ls-files` 取文件清单时跳过以 `/` 结尾的条目（嵌套仓库）；等待服务就绪用截止时间，并按 build 后冷启动的实测时长设定。
- 原因：`.claude/skills/kubai-icons/` 是嵌套 git 仓库，`readFileSync` 读到目录报 EISDIR，`agent:verify` 一直没跑起来；修好后 Web 冷启动约 1 分钟才应答，原等待约 30 s，sync 误报失败（2026-11-14 已出现过一次）。
- 证据：`scripts/agent/workflow.mjs` 的 `listedFiles`、`tests/agent-workflow.spec.mjs`；`.codex-tmp/agent-workflow/verify-1795943698236/`。
- 观察日期：2026-11-14、2026-11-29，Seen 2。
- 验证：`npm run agent:verify -- all` 通过，Web 与 Desktop 均刷新。
- 晋升：未达到三个独立日期。

## L-056：拆分 Remote 与切换插件行要按宿主真实契约验收

- 状态：观察中。
- 规则：一个插件包挂多个 Remote 时，每个 Typert 贡献用独立包名，并逐个挂载、容忍单个失败；切换 bundle 行先 `listPlugins()` 按 `patchId` 取 `entryId`，以 `changed` 判断结果。
- 原因：单元测试全绿，但真实宿主拒绝同名 Typert 包，`Promise.all` 让全部 Remote 失效；`setPluginEnabled` 不认补丁行 id；另一行的重载失败让成功的切换显示为失败。
- 证据：[来源插件化任务](docs/development/tasks/plugin-split.md) 的 P5 真实 Web 验收；`tests/client-remote-face.spec.ts` 的 Typert 包名用例。
- 观察日期：2026-11-10，Seen 1。
- 验证：agent-browser-test 中 web-chat 缺席时设置页与菜单正常；本地插件行关→开往返通过。
- 晋升：未达到三个独立日期。

## L-055：GitHub Release 图片不能沿用仓库相对路径

- 2026-10-30：v0.5.2 正文直接复制仓库 README，demos/new-local-sources.gif 在 Release 页无法解析。发布前转换 Markdown 图片为原发布 SHA 对应的 raw.githubusercontent.com 绝对 URL；保留正文及仓库内相对链接。正常与恢复 workflow 共用转换脚本。

## L-054：npm 接受上传与版本公开是两个阶段

- 2026-10-30：Actions 41050564137 的 npm publish 返回成功并提示处理中，随后约五分钟查不到版本使整个发布 job 失败。上传与核验拆成独立 job，核验增加等待；重跑失败 job 不重复上传。GitHub Release 必须显式创建，不会随 npm 自动同步。
- 入口：docs/development/workflow.md 的 GitHub Actions 发布。

## L-053：本机 npm 认证失败不代表 CI 发布受阻

- 2026-10-30：archive 分支保留 release.yml 与 OIDC 发布脚本，但当前 main 未包含它们。判断发布阻塞前检查归档分支、workflow 与 npm-release 环境；本机 E401 仅证明本机认证失败。
- 恢复入口见 docs/development/workflow.md 的 GitHub Actions 发布；OIDC 是否有效仍须实际发布验证。

## L-052：跨平台清理与验收不能依赖 Windows 假设

- 状态：观察中，2026-10-30。
- Linux CI 实测删除后新建同名文件可复用 inode；附件清理仅比较 dev/ino 会误删替换文件。身份核对增加 birthtime，保留目录身份和非递归清理；确定性复用 inode 回归在旧实现失败、新实现通过。
- OpenList 权限测试必须分别验证 Windows ACL 与 POSIX chmod，不能在所有系统期待 ACL 调用。
- 真实语料测试须按被测适配器选样；不能将最大 .jsonl.zst 直接交给只支持 .jsonl 的原生读取器。修正选样后仍须保留新暴露的文本预算失败，不以选样修正宣称整个测试通过。
- 证据：[0.5.2 累计验收](docs/testing/releases/0.5.2-acceptance-report.md)，首次三平台 CI 与 inode red/green。未晋升通用规范。

每次任务开始阅读。只记录有证据的返工、验收遗漏或有效做法；用户决定写环境/标准文档，不伪装成事故。

## L-001：后台程序不能继承同步命令的输出管道

- 状态：观察中
- 规则：Windows 上通过同步子进程启动常驻应用时，将输出直接写入文件，并单独验证启动命令能正常返回。
- 原因：本次双环境刷新已启动 Web/Desktop，但 Electron 后代持有管道，上层 Node 命令无法结束；仅检查服务存在未发现这个问题。
- 证据：`scripts/agent/workflow.mjs` 的 sync 使用文件描述符；本次实际复测日志 `.codex-tmp/agent-workflow/sync.log`，命令退出码 0。
- 观察日期：2026-10-18（Asia/Shanghai），Seen 1。
- 验证：`npm run agent:sync` 完成后返回，两进程刷新；服务可达与真实 UI 验收仍分别报告。
- 晋升：未达到三个独立日期，暂不晋升。

## L-002：profile 的设置目录不等于会话目录

- 状态：观察中
- 规则：验证测试环境隔离时，分别核对设置存储和宿主 session persistence 的实际根目录，并在真实页面检查是否仍显示日常会话。
- 原因：本次 Web 冒烟发现 `storage-json` 已独立，但宿主 `session-persistence-jsonl` 仍默认使用共享 DSH_HOME/sessions；仅检查前者不足以证明隔离。
- 证据：宿主 `dsh-base/cordis.patch.yml` 的两个独立配置项；刷新脚本现已要求两项均指向测试 profile。没有修改或删除原日常会话。
- 观察日期：2026-10-18（Asia/Shanghai），Seen 1。
- 验证：启动前配置断言与真实页面复查，见本次流程验证报告。
- 晋升：未达到三个独立日期。环境隔离本身是用户已要求的不变量，此条记录具体遗漏机制。

## L-004：自然请求验收不能附加用户未要求的限制

- 状态：观察中。
- 规则：自然请求按用户意图验收；“现在做到哪了”可以包含实时状态检查。分别判断引用读取、外部产物存在性与回答依据，不能因旧文件缺失就归咎于引用框架。
- 原因：本次把检查实时目录判为范围偏离并提前停止多引用测试，用户指出旧任务可能已手动清理。复核发现 OpenCode 会话与正文仍在、DSH 读取正常，缺失的是临时产物目录；删除原因无法证明。
- 证据：`docs/development/tasks/local-reference-protocol.md` 的累计 Web 记录及官方日志事件编号。
- 观察日期：2026-10-19（Asia/Shanghai），Seen 1。
- 验证：撤回实时检查导致框架失败的判定；OpenCode 当前读取 PASS，删除原因只留回答准确性备注，多引用中断记 BLOCKED，不改为 PASS。精确协议与自然请求仍分别记录。
- 晋升：未达到三个独立日期，暂不晋升。

## L-005：替换官方菜单必须审计原生引用 owner 与宿主版本

- 状态：观察中。
- 规则：禁用官方 UI 插件时，遍查其全部注册项及固定 owner 的调用方；分别验证候选插入、原生 drop/paste、复制、发送、预览和消息渲染，明确检查的上游版本。
- 原因：RA 菜单正常和关闭 RA 后官方菜单恢复，不能证明原生 `source: 'reference'` 可序列化；本机旧包也不能反证新版 `ui-reference` 已迁入的 userText 规则与文件卡片。
- 证据：[兼容审计](docs/development/tasks/native-reference-compatibility.md)，含旧实现失败的 codec/图标回归、官方源码版本、真实 Web 发送及官方 Session Log 事件定位。
- 观察日期：2026-10-19（Asia/Shanghai），Seen 1。
- 验证：1130 项测试通过；Web 桥接模拟与真实文件读取通过；Desktop 按用户要求暂缓，新版完整宿主 UI 未运行，两者均不写 PASS。
- 晋升：未达到三个独立日期，暂不晋升。

## L-006：候选附加状态查询也会拖慢官方来源

- 状态：观察中。
- 规则：候选过滤后只补充实际匹配项需要的附加状态；性能排障分别记录宿主查询、客户端投影与浏览器停顿，固定测试工作区。
- 原因：RA 无匹配的本地 Agent 查询仍调用多个 Chat Import scanDiscover，每次枚举 DSH 持久化会话，官方会话查询曾达 2923 ms；移除无效调用后宿主测得 27–88 ms，但重载期浏览器仍有另一类停顿。
- 证据：[issue #13 累计记录](docs/development/tasks/issue-13-reference-ownership.md)；web.spec.ts 无匹配零调用及重复根目录回归。
- 观察日期：2026-10-22（Asia/Shanghai），Seen 1。
- 验证：Red/Green 与 1151 项测试通过；稳定 Web 连续查询已测，未声称消除所有重载停顿。
- 晋升：未达到三个独立日期，暂不晋升。

## L-007：功能卡按页渲染不等于媒体按需加载

- 状态：观察中
- 规则：检查构建产物和 npm 包，不能仅凭 UI 每次只渲染一张图片就判断启动时未携带全部媒体。
- 原因：0.5.1 构建将所有卡片 GIF 编成 data URI，客户端达到 34,825,059 bytes；按页渲染没有消除这部分 JS 载荷。
- 证据：[Issue 15 验证记录](docs/development/tasks/issue-15-release-media.md)；远程 URL 后客户端为 2,889,956 bytes，实际包中无 GIF。
- 观察日期：2026-10-28，Seen 1。
- 验证：完整 check 通过，全部远程图片内容哈希一致；真实双端 UI 和运行时内存对照仍未完成，不将文件缩小等同于已测内存收益。
- 晋升：未达到三个独立日期。

## 新条目模板

### 2026-10-29 验收补记

- 跨分支测试应独立 storage/session：main 新增 provider 数据会使旧基线 schema 拒绝，不能把这种环境污染归因于候选补丁。
- 前缀验收先核对引用入口 owner：测试 profile 显式启用官方 ui-reference 时，文件搜索由官方入口处理。每条查询使用新页面并等待目标候选，不能用固定短等待或上一查询残留项判定结果。
- DSH 会话 zstd 文件可包含多个 frame；只解压首帧只能看到 metadata，不能据此判断消息丢失。逐帧解压并与真实 UI 对照。
- 证据：[Issue 15 累计验收](docs/testing/releases/0.5.1-issue15-20261029.md)。本次观察，不晋升通用规范。

## L-003：宣传卡文字核对不能替代布局验收

- 状态：观察中。
- 规则：长 Markdown 与 GIF 卡片必须查看实际截图，检查弹窗、媒体和翻页按钮是否处于视口内；安装新包后分别核对磁盘版本与宿主实际加载版本。
- 原因：双语卡片验收只核对文本与语言，遗漏长文案撑出屏幕；用户安装 0.5.0 后旧宿主仍显示 0.4.4。
- 证据：`docs/testing/releases/0.5.0-acceptance-report.md` 第 13、14 节及对应截图。
- 观察日期：2026-10-18（Asia/Shanghai），Seen 1。
- 验证：六张卡片实际 DOM 尺寸、GIF contain、可见底栏与新版截图已核对；窄窗口与 Desktop 实际窗口仍待验收。
- 晋升：未达到三个独立日期，暂不晋升。

```markdown
## L-001：简短标题
- 状态：观察中 / 已晋升 / 已失效
- 规则：一句可执行的规则。
- 原因：真实失败或做对了什么，影响是什么。
- 证据：commit / issue / 本地报告路径和具体检查结果。
- 观察日期：YYYY-MM-DD（Asia/Shanghai）；同一天多次只算一次。
- 验证：修复有效的证据，包括 red/green 或真实界面验证。
- 晋升：第三个不同日期再次出现时，链接到 standards.md 中对应规则；未达到写“未达到”。
```

允许记录 Done right，不为了凑数量编造历史。晋升后保留证据并链接唯一规则，不复制两份规则正文。

## L-0263：新增来源要测目录发现及多文件版本
- 状态：观察中。
- 规则：升级上游扫描器时同时测试显式文件和实际目录布局；目录型数据库的版本必须包含子文件，不能只看目录 mtime。
- 原因：Copilot VS Code 显式 JSON 可读取，但目录发现只接受 chatSessions 布局；豆包 LevelDB 的已有文件更新不一定改变目录时间。
- 证据：`tests/local-conversation-scanner.spec.ts`、`tests/local-conversation-reader.spec.ts`、`docs/development/tasks/chat-import-0263-sources.md`。
- 观察日期：2026-10-30，Seen 1。
- 验证：两种 Copilot 的目录发现、豆包子文件变更使旧 revision 失效、非普通文件拒绝读取均已回归。
- 晋升：未达到三个独立日期，暂不晋升。

## OpenCLI 适配器拆分文件后必须保留 cli( 标记
- 状态：观察中。
- 规则：拆分 `opencli-plugin/*.js` 时，注册站点的文件里必须保留一处能被 OpenCLI 识别的 `cli(` 文本（如 `// OpenCLI discovery marker: registerProvider performs the cli() calls.`）；改动后用随包 OpenCLI 跑 `dsh-<site> --help` 确认命令已注册。另外，全局 `~/.opencli/plugins/dsh-chat-history` 是指向某个工作区 `opencli-plugin` 的 junction，在一个工作区测试前先核对它指向哪里。
- 原因：OpenCLI 2.0 只加载文本匹配 `/\b(?:cli|registerSiteAuthCommands|onStartup|…)\s*\(/` 的模块。main 未提交的 chatgpt/gemini/grok 改为 `registerProvider` 后没有这个标记，导致 `Unknown command: dsh-chatgpt` 等；而全局 junction 仍指向 main，所以 claude 工作区的测试环境也受影响。
- 证据：agent-browser-test 同步状态中 chatgpt/gemini/grok 报 unknown_command；随包 OpenCLI `dsh-deepseek --help` 正常、`dsh-chatgpt --help` 只输出通用用法。
- 观察日期：2026-11-11，Seen 1。
- 验证：未修复（main 未提交改动不归本工作区管理）；已定位。
- 晋升：未达到三个独立日期，暂不晋升。

## 设置页特殊按钮会被宿主深色主题按钮规则覆盖
- 状态：观察中。
- 规则：设置页里需要自定义底色的按钮（如「立即尝试」渐变按钮），背景、文字色、边框加 `!important`，并在深色主题的真实页面里用 `getComputedStyle` 核对；jsdom 测试看不出样式冲突。
- 原因：`body[data-ds-dark-theme] .dsh_ref_settings button`（特异度 0,2,2）高于 `.dsh_ref_settings .x>button`（0,2,1），渐变被改回模块灰底。
- 观察日期：2026-11-11，Seen 1。
- 验证：3081 深色主题下按钮计算样式为渐变。
- 晋升：未达到三个独立日期，暂不晋升。
