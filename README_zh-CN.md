<a name="readme-top"></a>

<p align="center">
  <img src="./images/readme/hero-zh-CN.svg" width="100%" alt="dsh-reference-anything：一个 @，引用万物。在 DeepSeek Harness 里输入 @，直接引用本地 Agent 对话、网页 AI 对话、文件与网盘。" />
</p>

<div align="center">

[English](./README.md) · **简体中文** &nbsp;|&nbsp; [安装](#安装) · [使用](#使用) · [支持的来源](#支持的来源) · [更新记录](./docs/release/history_zh-CN.md)

[![][stable-version-shield]][stable-version-link]
[![][alpha-version-shield]][alpha-version-link]
[![][typescript-shield]][typescript-link]
[![][dsh-plugin-shield]][repository-link]
<br/>
[![][github-stars-shield]][github-stars-link]
[![][github-forks-shield]][github-forks-link]
[![][github-issues-shield]][github-issues-link]
[![][github-license-shield]][github-license-link]<br/>
![awesome · DSH plugin](https://awesome-dsh-plugin.com/badge.svg)
[![][npm-downloads-shield]][npm-package-link]
[![dshfind](https://dshfind.com/api/badge/Chael-Chael/dsh-reference-anything?lang=zh)](https://dshfind.com/zh/plugins/Chael-Chael/dsh-reference-anything?ref=badge)

</div>

<div align="center">

<img src="./images/demo.gif" alt="dsh-reference-anything 功能演示" width="800" />

</div>

**Reference Anything 是 DeepSeek Harness（DSH）的 `@` 菜单插件。** 在 Codex 里聊过的方案、ChatGPT 里的讨论、网盘里的文档，都可以用 `@` 直接交给 DSH，不用切换窗口复制粘贴。

## 安装

桌面端和网页端步骤相同：

1. 打开侧栏的 **插件**，点 **添加插件**。
2. 输入 `dsh-reference-anything`，点 **安装**。
3. 安装完成后点 **立即启用**；如果提示重启，重启 DSH 即可。

需要 DSH `0.2.0-rc.2` 或更新版本。之后有新版本时，在插件详情页更新。

<details>
<summary>其他安装方式</summary>

**让 DSH 安装**：在标准模式的会话里说“帮我安装并启用 dsh-reference-anything 插件”。

**命令行**：

```sh
# 网页端
dsh plugin --profile web add --allow-build=@jackwener/opencli dsh-reference-anything

# 桌面端：先启动过一次，再完全退出后执行
dsh plugin --profile desktop add --allow-build=@jackwener/opencli dsh-reference-anything
```

pnpm 11 默认拦截依赖的安装脚本，`--allow-build` 只放行读取网页对话所用的 OpenCLI。

**DSH Market**：在[社区插件市场](https://dshmarket.com/zh/p/Chael-Chael/dsh-reference-anything/)中安装。

桌面端和网页端的插件相互独立，两边都用就要各装一次。

</details>

## 使用

输入 `@`，选中一项，按 `Enter` 插入，然后写下你的要求：

> `@缓存策略设计` 对照这段 Codex 对话，检查方案是否已经实现。

在 `@` 后加上快捷词，可以只搜一类内容：

| 输入 | 找到什么 |
| --- | --- |
| `@codex:` | Codex 的历史对话 |
| `@chatgpt:缓存` | 与“缓存”有关的 ChatGPT 对话 |
| `@file:README` | 工作区里的文件和文件夹 |
| `@drive:` | 已连接的网盘文件 |
| `@agent:` / `@chat:` | 全部本地 Agent 对话 / 全部网页 AI 对话 |

快捷词可以在设置里修改。冒号后不要加空格，空格会关闭菜单。

### 接着之前的对话聊

选中一段本地对话后按 `Tab`，可以把它导入 DSH 继续聊。导入需要另装 [Chat Import](https://github.com/Nwflower/dsh-chat-import) 0.27.3 或更新的兼容版本；只引用则不需要。

![按 Tab 打开导入选项，把本地历史对话导入 DSH 继续聊；使用虚构数据](./docs/release/0.5.0/demos/agent-import.gif)

### 逐层浏览文件夹

选中文件夹后按 `Tab` 进入，按 `Enter` 引用整个文件夹。

![在 @ 菜单中按 Tab 进入子目录，按 Enter 引用文件夹](./docs/release/0.5.0/demos/folders.gif)

### 按自己的习惯排菜单

设置页就是你的 `@` 菜单：拖动排序，点 × 移除，也可以改每组显示几条。

![在设置页拖动排序、移除和加回分组、修改每组条数；使用示例内容](./docs/release/0.6.0/demos/settings-menu.gif)

## 支持的来源

| 来源 | 包含 | 使用前需要 |
| --- | --- | --- |
| 本地 Agent 对话 | Claude Code、Codex、Cursor、Gemini CLI 等 38 种 | 无需登录，自动识别 |
| 网页 AI 对话 | ChatGPT、Claude、Gemini、DeepSeek、Grok、Kimi、Qwen、千问、豆包 | [连接平台](#连接网页-ai-对话) |
| 网盘文件 | OneDrive、阿里云盘、百度网盘、夸克、Google Drive 等 | [连接网盘](#连接网盘) |
| DSH 内容 | 工作区文件、历史会话、命令、Skills、已安装的插件 | 无 |

<details>
<summary>全部 38 种本地 Agent 来源</summary>

Claude Code、Codex、Cursor、Gemini CLI、Antigravity、Reasonix、opencode、mimocode、zcode、Grok Build、OpenClaw、Pi、Hermes、Kimi、Kilo Code、Qoder、ChatGPT 导出、WorkBuddy、Qwen Code、Continue、Cline、Goose、DSH 4、Zed、Crush、Teleagent、Trae Work、Vibe、DSH、oh-my-pi、Copilot VS Code、Copilot CLI、豆包桌面版、CodeBuddy Code、CodeArts、openCoWork、Cherry Studio、jcode。

- Claude Code 和 Codex 用真实记录验证过；其他格式主要用测试样例验证，可能因工具版本而异。
- Cherry Studio 和 jcode 默认关闭，需要在设置中打开。
- 豆包桌面版只能引用正文已缓存到本机的对话。

</details>

### 连接网页 AI 对话

1. 在浏览器里登录要用的平台。
2. 打开 **设置 → 引用万物**，在「网页端 AI 对话」一行点 **连接平台**，选择平台后点 **一键安装**。
3. 按提示安装浏览器扩展，回到设置页点 **重新检查**，然后开始同步。

Qwen、千问和豆包还需要点 **连接账号**。DeepSeek 和 Kimi 也可以连接账号，之后读取时不必开着浏览器。千问和 Qwen 目前只读取普通历史，豆包只读取最近一页。遇到问题见[详细安装说明](./docs/guide_zh-CN.md#可选连接网页-ai-对话)。

### 连接网盘

在设置页「网盘文件」一行点 **连接网盘**。网盘通过 OpenList 连接，插件不会修改云端文件。

## 隐私

- **只读**：引用不会修改原来的对话和文件。导入是单独的操作，默认需要确认。
- **读取范围**：DSH 只能读取你用 `@` 引用的内容。例外是同一工作目录下的本地 Agent 对话，不用 `@` 也能读取。关闭某个来源后，旧引用也不能再读取。
- **本机保存**：网页对话默认只保存标题等索引信息，用到时才读取正文；也可以选择把正文存到本机。
- **登录凭据**：连接账号后，凭据存入系统密钥库，不会写成明文文件。

引用的内容会随你的消息发给 DSH 当前使用的模型。

## 更多

- [详细说明](./docs/guide_zh-CN.md)：各来源的用法、搜索规则、模型侧协议和存储方式
- [v0.6.0 发布说明](./docs/release/0.6.0/README.md) · [全部更新记录](./docs/release/history_zh-CN.md)
- [反馈问题或提出想法][github-issues-link]

DSH 仍处于 Beta 阶段，接口变化可能影响部分功能，插件会随之更新。

<details>
<summary>Roadmap</summary>

- [x] 支持引用本地其他 Agent 的历史对话
- [x] 支持继续引用的本地 Agent 会话（Continue Session）
- [x] 支持通过 OpenList 引用网盘文件
- [ ] 在插件内管理网盘文件（开发中；当前不会修改云端文件）
- [ ] 更多的关键词搜索匹配规则，黑名单、白名单等（特别对于file search）
- [ ] 支持引用更多 AI 对话平台消息
- [ ] 更静默的 AI 对话同步机制
- [ ] 支持引用电脑上打开的应用窗口、浏览器窗口
- [ ] 增加跨来源全文与语义搜索，展示命中片段并统一排序（P0）
- [ ] 降低跨平台来源的配置成本，支持自动检测、断线恢复、多账户隔离和同步状态反馈（P1）
- [ ] 支持可选地继续引用的本地 Agent 任务，并带入目标、关键文件和未完成事项（P2）
- [ ] 增加来源、时间和引用范围展示、敏感内容过滤及本地缓存清理入口（P2）
- [ ] 更多 Idea 欢迎在 Issues 中提出！

</details>

## 致谢与许可

本地 Agent 对话的扫描和解析代码改编自 [Nwflower/dsh-chat-import](https://github.com/Nwflower/dsh-chat-import)（MIT）。文件与会话引用使用 DSH 官方的 `@deepseek-ai/dsh-file-reference` 和 `@deepseek-ai/dsh-session-reference`。网页对话通过 [OpenCLI](https://github.com/jackwener/opencli)（Apache-2.0）连接。

本项目使用 [MIT 许可证](./LICENSE)，第三方声明见 [NOTICE.md](./NOTICE.md)。

[repository-link]: https://github.com/Chael-Chael/dsh-reference-anything
[typescript-link]: https://www.typescriptlang.org/
[typescript-shield]: https://img.shields.io/badge/TypeScript-3178C6?labelColor=black&logo=typescript&logoColor=white&style=flat-square
[dsh-plugin-shield]: https://img.shields.io/badge/DSH-plugin-ffffff?labelColor=black&style=flat-square
[stable-version-shield]: https://img.shields.io/github/package-json/v/Chael-Chael/dsh-reference-anything/main?color=369eff&label=stable&labelColor=black&style=flat-square
[stable-version-link]: https://github.com/Chael-Chael/dsh-reference-anything/tree/main
[alpha-version-shield]: https://img.shields.io/github/package-json/v/Chael-Chael/dsh-reference-anything/alpha?color=f59e0b&label=alpha&labelColor=black&style=flat-square
[alpha-version-link]: https://github.com/Chael-Chael/dsh-reference-anything/tree/alpha
[npm-downloads-shield]: https://img.shields.io/npm/dt/dsh-reference-anything?color=cb3837&label=downloads&labelColor=black&style=flat-square
[npm-package-link]: https://www.npmjs.com/package/dsh-reference-anything
[github-stars-link]: https://github.com/Chael-Chael/dsh-reference-anything/stargazers
[github-stars-shield]: https://img.shields.io/github/stars/Chael-Chael/dsh-reference-anything?color=ffcb47&labelColor=black&style=flat-square
[github-forks-link]: https://github.com/Chael-Chael/dsh-reference-anything/forks
[github-forks-shield]: https://img.shields.io/github/forks/Chael-Chael/dsh-reference-anything?color=8ae8ff&labelColor=black&style=flat-square
[github-issues-link]: https://github.com/Chael-Chael/dsh-reference-anything/issues
[github-issues-shield]: https://img.shields.io/github/issues/Chael-Chael/dsh-reference-anything?color=ff80eb&labelColor=black&style=flat-square
[github-license-link]: https://github.com/Chael-Chael/dsh-reference-anything/blob/main/LICENSE
[github-license-shield]: https://img.shields.io/badge/license-MIT-white?labelColor=black&style=flat-square
