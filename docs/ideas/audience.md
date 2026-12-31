# 谁会用 Reference Anything？

主帖面向资料散落在多个地方、想在 DSH 里一起用的人。下面三条短帖按场景分别投放。第一次演示可以选 Codex 或 Claude Code 的本地会话，引用时无需另装 Chat Import。

## 主帖 · 中文 / English

> 需求写在网盘文档里。方案是跟 ChatGPT 聊的。Codex 说 bug 修好了。
>
> 第三次了。
>
> 我想让 DeepSeek Harness 对照着查一下。切到第三个窗口的时候，我突然有个架构问题想请教一下各位。
>
> **凭什么我来当 API？**
>
> 所以我写了 Reference Anything。给 DSH 装上，连好网页端和网盘，敲 `@` 选你要的材料。
>
> 我现在只负责问「那它怎么还在报错？」

> The spec’s in Google Drive. The plan’s in ChatGPT. Codex fixed the bug.
>
> For the third time.
>
> I wanted DeepSeek Harness to look at all three. By tab three I’d identified a fascinating architectural decision.
>
> **I’m the API.**
>
> So I built Reference Anything. Install it in DSH, connect your web chats and cloud drive, then type `@` to pick your sources.
>
> Now I get to focus on the hard part. “So why is it still broken?”

演示用同一个导出功能串起三份材料。网盘需求写着「保留前导零」，ChatGPT 方案要求把编号当作文本，Codex 对话里只测了 `123`。在 DSH 中引用这三项，问「漏测了哪个输入？」用 `00123` 验证。拍摄时标明网页对话已同步、网盘已连接。

## 三条定向推广草稿 · 中文 / English

### 给刚开始用 DSH 的 Codex 和 Claude Code 用户

> 「所以你做了个 ADE？」
>
> 没。想同时管五个 Agent，去用 Orca、T3 Code、Paseo、Lody。
>
> 我只是想让 DeepSeek Harness 看一眼我跟 Codex 聊的方案。复制到第三屏的时候，我有个技术问题。
>
> **凭什么我来当 API？**
>
> 所以我写了个插件。装上 Reference Anything，敲 `@codex:`，选那段对话。现在我失业了。挺好。

> “So you built an ADE?”
>
> No. Go use Orca, T3 Code, Paseo, Lody, etc.
>
> I just wanted DeepSeek Harness to read my Codex thread. Three screens into copying it over, I had a technical question.
>
> **Why the hell am I the API?**
>
> So I built Reference Anything. Type `@codex:`, pick the thread. I’m out of a job. Huge win.

演示放在 DSH 插件介绍和开发者社区。先展示原对话里定下的三个改动，再切到只完成两项的项目，让 DSH 找出遗漏的一项。把原决定和实际代码一起留在画面里，观众可以自己核对。

### 给习惯在网页上聊方案、在 DSH 里动手的人

> 我问 ChatGPT 能不能把刚才聊的方案写成一份 prompt，好让我发给 DeepSeek Harness。
>
> 它说当然可以。
>
> 等等。我在让一个 AI 教我怎么跟另一个 AI 说话。
>
> 算了。给 DSH 装上 Reference Anything，连好 ChatGPT，同步一下。敲 `@chatgpt:` 选中原对话。
>
> 我的 prompt 现在是「按第二版做」。

> I asked ChatGPT to write a prompt explaining our plan to DeepSeek Harness.
>
> “Absolutely!”
>
> Hang on. I’m asking an AI to teach me how to talk to an AI.
>
> Anyway. Install Reference Anything in DSH, connect and sync ChatGPT, then pick the chat with `@chatgpt:`.
>
> My prompt is now “Go with option two.”

适合发工作流短视频。用两版差异明显的需求做演示，保留首次连接的画面。用新建的示例对话，展示 DSH 是否落实了第二版的改动。

### 给经常回头查旧决定的项目维护者

> 「哪个天才把这个依赖锁死在两年前的版本？」
>
> `git blame` 说是我。
>
> 谢谢你，Git。我想问的是为什么。
>
> 给 DeepSeek Harness 装上 Reference Anything，直接问「去翻翻之前的 Claude Code 对话。当时为什么锁版本？现在能升了吗？」
>
> 同一工作目录下的本地 Agent 对话，连 `@` 都省了。

> “Which genius pinned this dependency to a two-year-old version?”
>
> `git blame` says me.
>
> Thanks, Git. I was hoping for a *why*.
>
> With Reference Anything installed, ask DeepSeek Harness “Check my old Claude Code chats. Why did we pin this? Can we upgrade now?”
>
> Local agent chats in the same working directory? You don’t even need the `@`.

适合在使用教程里演示。用同一工作目录下的历史会话，展示 DSH 实际查到的原话和今天的依赖版本。跨目录会话需要用户明确 `@`。

## 后续功能建议

1. **在本地对话里搜原话。** 先让用户用一句记得的话找到标题完全无关的 Codex 或 Claude Code 会话。候选里显示命中上下文、来源与日期。优先当前项目，按需索引，保留来源开关与目录限制。用真实长会话检查能否选对，并观察索引占用和输入延迟。
2. **选中几轮对话再引用。** 从命中位置展开上下文，选定范围后插入。用前后结论相反的两版方案验证，检查实际发送的预览和后续读取范围。把「定位到这段」和「只允许读取这段」分清，尤其要考虑同目录原有读取权限。
3. **连接网页平台后回到刚才的搜索。** 沿用已有的连接和同步入口，让 `@chatgpt:` 单独显示 ChatGPT 的连接和同步状态。登录或重连后恢复原来的搜索词，直接列出匹配对话。找第一次使用的人试，看能否从空菜单走到成功引用一条对话。

先分别验证这三类人最常卡在哪里。若用户能找到对话却经常选错版本，优先做片段选择。若用户在连接网页平台前就放弃，先改善连接流程。以上均为建议，演示发布前需用实际结果核对文案。
