# 任务跟踪清单

用户与 Agent 共用的待改 / 待测总表。每项只写一句话 + 链接，细节留在对应任务记录。
完成后勾选并注明日期与证据位置；新任务开工时先在这里加一行。`[ ]` 未做，`[~]` 进行中，`[x]` 完成，`[!]` 阻塞。

最后整理：2026-11-29（基于 8e37dcd + 未提交工作区；已汇总截至 2026-11-20 各会话的未落盘进展）

## 0. 用户近期重点（2026-11-13 定）

目标版本：**0.6.0 为上限**，下列 1/3/4/5 进入 0.6.0，抓紧测试；网盘自主性推迟到 0.6.0 之后。

1. [~] **网页 AI 引用 Token 化** → 见下方「网页 AI Token 优先」
2. [ ] **（0.6.0 后）网盘自主性功能提升**：范围待定（例：模型自主浏览/搜索/下载网盘内容）。开工前写任务记录并与用户确认范围
3. [x] **测试用户自定义插件可行性**（2026-11-18，测试 Web **PASS**；Desktop 按用户要求不做）：notes 示例按技能流程构建、`dsh plugin add` 装入 agent-browser-test，走通注册 → @ 菜单（本地过滤，无逐键请求）→ 模型读取 → 未 @ 的条目 UNAUTHORIZED → 关闭插件行后菜单消失、读取 NOT_FOUND → [P2 任务记录](tasks/instant-reference-query-p2.md#真实宿主验收2026-11-18)
4. [~] **优化 tools 格式和结构** → 见下方「统一引用工具与附件读取」
5. [~] **适配新版 OpenCLI 与 Chat Import**：bundled reader 0.26.6（2026-11-15 已跟进到 0.26.7，导入最低版本仍为 0.26.6，等 0.26.7 上 npm 再评估）、新增 CodeBuddy / CodeArts / openCoWork 来源、OpenCLI 2.0.3 与最低版本已更新；typecheck + vitest 通过；真实数据与宿主菜单验收 NOT_RUN → [任务](tasks/chat-import-0266-opencli-203.md)

6. [ ] **评估子插件作为独立 npm 子包发布**（2026-11-13 提出）：目标是各来源插件可单独更新。需核实：DSH 宿主能否独立安装/更新同一包族的多个插件、对核心 `references` 的版本依赖与兼容声明、设置迁移与自更新是否按插件分别处理、发版流程改为多包。注意：2026-11-10 曾选定单包方案（[来源插件化](tasks/plugin-split.md)），本项是重新评估，先出结论再决定是否进 0.6.0

7. [~] **（0.6.0）主动引用：空状态引导 + 推荐 pill**（2026-11-14 提出并定进 0.6.0）→ [计划](../ideas/proactive-reference-hints.md)
   - [x] ~~空状态引导~~（2026-11-18 用户决定删除：文案只列产品名、分不清来源类别；`empty-hint.tsx`、`hint-usage.ts`、对应测试与 `hint.*` 文案已移除）。原记录：（2026-11-15，未提交）：`src/client/empty-hint.tsx`、`hint-usage.ts`，`tests/client-empty-hint.spec.tsx` 7 项；typecheck + 全量 vitest 通过（1236 passed）；build + `agent:sync -- all` 后在测试 Web（3081）**PASS**：提示接在原生 placeholder 后显示，点击插入 `@` 并打开菜单、提示隐藏，清空后恢复，375px 宽度下自动隐藏且无横向滚动。**NOT_RUN**：插入 3 次外部引用后提示退役（只有单测覆盖计数器）、Desktop 窗口验收
   - [~] 推荐 pill（2026-11-14～11-18 已实施，未提交；状态与剩余工作见[计划第 7 节](../ideas/proactive-reference-hints.md#7-实施状态2026-11-29-汇总)）
     - [x] 草稿跟踪、推荐引擎、pill 条、按已加载来源过滤：`draft-tracking.ts`、`suggest.ts`、`suggestion-bar.tsx`，挂在 `conversation.input.dock`；`tests/client-suggest.spec.ts`
     - [x] 入场 / 退场动画改用 transitions.dev 的曲线与时长（2026-11-18）；typecheck 与 suggest 测试通过，已 build 并同步到测试 Web 与 Desktop
     - [ ] Desktop 上实际观看动画手感（Browser 面板隐藏时无法播放帧，需用户在 Desktop 输入几个字确认）
     - [ ] 计划第 6 节验收：10 条真实草稿测命中率，记录一次推荐搜索耗时
     - [ ] 计划第 4 节步骤 7：Web + Desktop 完整验收证据

## 1. 进行中的开发

- [~] **@ 查询提速**（2026-11-15）→ [方案](../ideas/instant-reference-query.md)
  - [x] P0 计时与速赢（未提交）：check 通过；测试 Web 实测本地 Agent 停顿后查询 1961 → 14 ms；冷启动 9–15 s 未解决；`agent:verify` 当时因 EISDIR BLOCKED（2026-11-29 已修复并 PASS） → [任务记录](tasks/instant-reference-query-p0.md)
  - [x] P1 本地 Agent 目录、预热与列表缓存（未提交）：check 通过；根因为 Codex 1358 个 .zst 无探测缓存（23.5 s）；测试 Web 重启后首次 `@` 本地 Agent 9–15 s → 349 ms，逐字 65–92 ms；Desktop 未手动验收 → [任务记录](tasks/instant-reference-query-p1.md)
  - [x] P2 第三方复用与网页会话目录（未提交）：check 通过（77 文件 / 1270 项）；第三方分组改为一行 `defineReferenceGroup`，示例删掉自带 Remote；测试 Web 网页会话逐字 55–102 ms、不再请求宿主；第三方分组 2026-11-18 测试 Web 端到端 PASS；Desktop 按用户要求不做 → [任务记录](tasks/instant-reference-query-p2.md)

- [~] **单一 `reference` 工具**（list/search/read 三动作，取代 `reference_*` 四工具；2026-11-14 用户说开始）：代码已实施，`tsc --noEmit` 与全量 vitest 通过（2026-11-14，见[方案第 11 节](../ideas/reference-single-tool.md)）；未提交
  - [ ] build + `agent:sync -- all` 后在真实 Web 跑：总结最近结论、找中段决定、看图片、读文件附件
    - 2026-11-14 第一次尝试 **BLOCKED**：DeepSeek 官方账号（deepseek-account / deepseek-flash）返回 402 `Insufficient Balance`，模型没有运行，未换提供商。已确认的部分：`@` 菜单找到 Codex 会话并插入；pre-step 注入的是新格式（`sources` 用法 + `references`，id 为 `codex:2026/10/31/rollout-…jsonl#<会话号>`，`total: 44`，预览 n 15–44，约 15.3 KB，未超 16 KiB）。会话含 Context handoff，所以带不完整 notice，与旧行为一致。测试会话为 agent-browser-test 的 `7ae290bb`。
    - 2026-11-14 第二次，用户指定改用 DeepSeek-V4.1-Flash · WorkBuddy（magpie / workbuddy/deepseek-v4.1-flash），仅可查看模式，会话 `4e30df7b`。测试数据是 10/31 的一个 Codex 会话（ACP 接入 T3，44 条，2 张图）。
      - 最近结论：**PASS**。只用预览就答对了，没有调用工具：T3 服务端已 ready、有 77 个模型，生效配置为 `acp-t3.mjs --profile acp`，升级后不用重配。
      - 中段决定：**PASS**。调用一次 `read`（无 `next`），从第 1 条读起，答对了 bin.js 相对路径、`desktop` profile 被 CLI 拒绝、stdout 污染三个问题，以及改用 `acp-t3.mjs` + `--profile acp` 的方案。
      - 看图片：**PASS**。`list` 该 id 得到 `>1`、`>2`、`>tools`，再 `read` `>2` 加 `as:"image"`，拿到 859×1051 像素。答对 Needs attention、"could not create a test session"，以及参数 bin.js / --profile / desktop。
        - 发现 list 的 `size` 比实际字节数多 1：base64 估算没有减去 `=` 填充。已修（`src/local-reference.ts` `base64Bytes`，测试改为断言实际字节数），重新 build 和 sync。
      - 读文件附件：**BLOCKED**，没有可用数据。
        - ChatGPT「解读热核纹理论文」（会话 `d6c0833a`）实时抓取报 `SOURCE_UNAVAILABLE`，原因是浏览器连接或登录。模型如实报告，没有编造。
        - Gemini「PDF多选题口诀梳理请求」（会话 `8d4e4825`）的正文能读，id 内 `search` 命中后把 `args.next` 交给 `read`，从命中处（`offset: 3`）续读。但这个对话同步时没带上 PDF，`list` 返回空，所以文件子项没测到。
      - 补测（用户指定 DeepSeek 远端最新对话，会话 `505307d9`）：先在 @ 菜单里重新同步，拿到「富士山雪景与AI周报」（`deepseek:46748bd9-…`，2 条，用户上传了一张照片和一份 PDF 周报）。@ 预览成功，正文读到了；但 `list` 该 id 返回 `items: []`，文件子项为空，**FAIL（取不到附件）**。
        - 模型如实说明打不开原件，只转述了助手回复里对 PDF 的概括，没有编造。
        - 根因：`opencli-plugin/deepseek-scripts.js:106` 只认 `attachments` / `files` / `file_infos` 三个字段，DeepSeek 实际返回的文件不在其中，所以 rows 的 `attachmentsJson` 为空。这段代码本次没有改动，设置文案也写着附件"尚未完整支持"，属于既有缺口，不是单工具改造引入的回归。需要拿真实 history_messages 返回的结构确认文件字段后再修。
        - **已修复（2026-11-14）**，见下方「DeepSeek 网页对话附件」一项。
      - 另外两点：web 引用的 @ 预览两次都报 `Reference preparation timed out`，之后工具读取正常，说明实时抓取比预览超时慢。`npm run agent:sync` 的 Web 就绪等待偏短，有一次报失败，但进程其实几秒后就开始监听了。
  - [ ] Desktop 同样四项
  - [ ] README 模型侧协议段落（中英）已按单工具改写，待用户审稿

- [x] **DeepSeek 网页对话附件（文件 / 图片）取不到**（2026-11-14 单工具真实 Web 验收发现 `list` 返回 `items: []`；同日修复）
  - 代码位置：修复已作为 `bf94b32`（`fix(web-chat): read DeepSeek uploaded files and images as attachments`）提交在 worktree 分支 `refs/heads/claude/jolly-bose-a8cdc6`，**未合并、未推送**。主目录 `claude/main-work` 的未提交工作区里已有内容相同的改动（2026-11-29 核对 `git diff` 该分支的代码与测试文件无差异），所以随主目录一起提交即可；之后该分支可直接丢弃，不要再合并（会与已提交的同一改动重复）。
  - 真实结构：文件在 `fragments[type=FILE].files[]`（`file_name`、`file_size`、`is_image`、`status`、`audit_result`、相对 `signed_path=/file?file_id&state`），无 mime 字段。`chat.deepseek.com/file?…` 只回 SPA HTML；文件实际在 `https://files.deepseeksvc.com/api` + `signed_path`，文档加 `ty=r`（原件），图片加 `ty=p&fmt=jpeg`（预览）。签名 URL 不需要 token，CORS 允许 chat.deepseek.com。
  - 改动：`opencli-plugin/deepseek-scripts.js` 映射 FILE 片段（扩展名推 mime，失败或审核未过标 unavailable）；`src/web-chat-token.ts` 与 `opencli-plugin/common.js` 只为 DeepSeek 放行该 file host，且不发送 token / cookie。测试：`tests/fixtures/web-chat/deepseek-history-files.json`（脱敏结构）及 `tests/web-chat-token.spec.ts`、`tests/opencli-attachment.spec.ts` 新用例；typecheck、全量 vitest（1229 passed）、`scripts/probe-web-chat-host.test.mjs` 通过。
  - 真实 Web **PASS**（agent-browser-test；build + `npm run agent:sync`，新会话「查找对话中上传的 PDF 文件」）：@ 该 DeepSeek 对话后，模型 `list` 得到 `>1`（image，226204）与 `>2`（file，4004876）；`read` `>2` 加 `as:"file"` 返回 localPath，磁盘文件 4004876 字节、`%PDF-` 头。图片子项未在 Web 里单独 `read`，下载 URL 只在探针脚本中验证为 200 image/jpeg。
  - 未解决（不属本修复）：模型随后用 pwsh 抽取 PDF 文本时，DSH 沙箱报 `SetNamedSecurityInfoW failed (Win32 5): grantWrite(D:\dsh-reference-anything)`，它请求 danger-full-access，已拒绝，所以没答出第一页标题。
  - [ ] Desktop 实测

- [~] **统一引用工具与附件读取**：只保留 `reference_list/read/search/attachment`，删除旧四个工具；云盘与第三方来源迁 ref + revision。→ [任务](tasks/reference-attachment-unify.md)
  - [x] 实现完成 → `agent:verify`（2026-11-29 **PASS**，基于 0f8b160 + 本次脚本修复：typecheck 通过，vitest 1269 passed / 7 skipped，build 成功，Web 与 Desktop 已刷新；日志 `.codex-tmp/agent-workflow/verify-1795943698236/`。2026-11-13 的 typecheck 5 处错误此前已修掉）
  - [x] `agent:verify` 脚本修复（2026-11-29）：① 嵌套仓库 `.claude/skills/kubai-icons/` 被 `git ls-files` 列成 `dir/` 导致 EISDIR，`scripts/agent/workflow.mjs` 的 `listedFiles` 跳过该条目，回归测试在 `tests/agent-workflow.spec.mjs`；② Web 冷启动约 1 分钟才就绪，`sync-environments.ps1` 的等待改为 150 s 截止时间，外层超时改为 240 s
  - [ ] Web 验收（agent-browser-test）
  - [ ] 50 MiB 附件经 OpenCLI 浏览器通道实测
  - [ ] 关闭来源 / 账号切换 / revision 变化后读取失败并给原因
- [~] **网页 AI Token 优先**（DeepSeek / Kimi 凭据、新 provider）：自动检查与 3082 设置页 PASS。→ [任务](tasks/web-chat-token.md)、[方案](../ideas/web-chat-token-first.md)
  - [ ] 方案剩余部分待用户拍板
  - [ ] 标准环境刷新（3081 绑定主目录导致 BLOCKED）
  - [ ] Desktop 实测
- [~] **来源插件化**：P1–P6 代码完成。→ [任务](tasks/plugin-split.md)
  - [ ] P4 每来源 Remote 的真实 UI 验收
  - [x] 第三方 `referenceSources` 在真实宿主装载示例（2026-11-18 测试 Web PASS，见上方第 0 节第 3 项）
  - [ ] Desktop 验收
  - [ ] 模型端真实读取（发版规程 4.5）
  - [ ] 插件行变化写入 Release 正文（用户审稿）

## 2. 待用户决定（未授权实施）

- [ ] 引用协议重设计 → [方案](../ideas/reference-protocol-redesign.md)
- [ ] 网页 AI 引用改进 → [方案](../ideas/web-chat-reference.md)
- [ ] 功能卡媒体迁移到 DSH 官方资源通道（等 DSH 0.2.2 正式版）→ [Ideas](../ideas/README.md)
- [ ] 设计系统加一节共用动画参数（2026-11-18 Agent 提议，用户未答复）：把 transitions.dev 的几组曲线 / 时长（入场、退场、弹簧、小位移、模糊量）写进 [design.md](../../design.md) 的 Interaction and motion 并注明来源，pill 改用这些共用值。只取数值、不引入其包、脚本或 MCP；模糊只用于小而短的元素；复制大段代码前先核实许可
- [ ] 升级 DSH 到 0.2.2-rc.5（2026-11-18 用户要求）：当时 npm 上只有到 rc.4（`next`），`latest` 仍是 rc.1，本机全局为 rc.1，未改动。等 rc.5 发布后升级，或用户决定先升 rc.4 → [环境约定](environments.md#dsh-宿主版本)

## 3. 遗留未测 / 失败项

- [!] 本地引用多引用端到端回答：BLOCKED（主动中断）；文件缺失原因归因不准 FAIL → [任务](tasks/local-reference-protocol.md)
- [ ] Antigravity 工具结果占位符替代真实内容的回归复测 → [任务](tasks/local-reference-preview.md)
- [ ] Chat Import API 异常提醒 UI：插件停用 `Failed to fetch` BLOCKED → [任务](tasks/chat-import-api-notice.md)
- [ ] 官方引用折叠：Desktop、原生拖放、关闭态模型读取未测 → [任务](tasks/issue-13-reference-ownership.md)
- [ ] 29 种来源扫描目录覆盖 ≠ 实机验收，需逐来源真实问答 → [0.5.0 清单](tasks/version-0.5.0.md)
- [ ] 全来源真实问答、确认导入写入、非默认设置升级保留、官方插件页在线更新 → [0.5.2 报告](../testing/releases/0.5.2-acceptance-report.md)
- [ ] 标准 `agent:sync` 因日常 Desktop 链接不符 BLOCKED → [环境约定](environments.md)

## 4. 下一版发布前

- [ ] 新版本验收报告（开头列 FAIL 与未测项）→ [发版规程](../testing/npm-release-checklist.md)
- [ ] 完整标准门禁 `agent:release:prepare` / `agent:release:gate`
- [ ] 干净安装 + 从上一正式版升级
- [ ] README / Release 正文 / GIF 初稿，交用户审稿 → [发布素材](release-materials.md)
- [ ] npm 认证恢复（上次 `npm whoami` E401）
- [ ] 宣传片 v2 分镜与 v1 成片文案待用户审阅 → [任务](tasks/intro-film.md)

## 5. 杂项

- [ ] 本地 Agent 探测缓存按目录去重：`reference_local_agent_probes` 实测 1.2 MB，Codex / Claude Code 的默认目录与设置里显式填写的同一目录被各存一份 → [P2 记录](tasks/instant-reference-query-p2.md)
- [ ] 丢弃已不需要的 worktree 分支 `claude/jolly-bose-a8cdc6`（内容已在主目录，见上方 DeepSeek 附件项；删除前确认）

- [ ] 清理旧 session zip 与 `.codex-tmp/local-protocol-web/` 解压目录（清单见[任务](tasks/local-reference-protocol.md)，删除前确认）
