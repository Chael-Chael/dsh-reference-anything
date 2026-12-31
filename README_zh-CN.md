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

**Reference Anything 增强了 DeepSeek Harness（DSH）原生的 `@` 菜单。** 装上插件后，输入 `@` 就能搜索和引用[四类内容](#支持的来源)。

- **本地 Agent 对话** · Codex、Claude Code、Cursor、Gemini CLI 等 38 种来源的历史会话
- **网页 AI 对话** · ChatGPT、Claude、Gemini、DeepSeek、Kimi 等 9 个平台的聊天记录
- **网盘文件** · Google Drive、OneDrive、百度网盘、阿里云盘、夸克等已连接网盘里的文件
- **DSH 内容** · 工作区文件和文件夹、历史会话、命令、Skills 和已安装的插件

### 我想同时管五个 Agent，该装这个吗？

**不。** 你该用 ADE（[Orca](https://orca.dev/)、[T3 Code](https://t3.codes/)、[Paseo](https://paseo.sh/)、[Lody](https://lody.ai/) 等）。

但如果你只是想让 DSH 看看网盘里的需求文档、跟 ChatGPT 聊出来的方案，还有 Codex 把同一个 bug「修好」了三次的那段对话……

复制粘贴到一半，你突然想到，*「等会儿，凭什么我来当 API？」*

对，我也这么想。装这个，敲个 `@`。

## 安装

需要 DSH `0.2.0-rc.2` 或更新版本。桌面端和网页端装法一样。两边都用？那就装两次。它们各管各的插件。

1. 打开侧栏的 **插件**，点 **添加插件**。
2. 输入 `dsh-reference-anything`，点 **安装**。
3. 点 **立即启用**。如果 DSH 提示重启，照做就行。

以后在插件详情页就能更新。

<details>
<summary>其他装法 · 让 DSH 自己装、用命令行或逛插件市场</summary>

**能不能让 DSH 自己装？** 能。在标准模式的会话里说「帮我安装并启用 dsh-reference-anything 插件」。

**想用命令行？**

```sh
# 网页端
dsh plugin --profile web add --allow-build=@jackwener/opencli dsh-reference-anything

# 桌面端：先启动过一次，再完全退出后执行
dsh plugin --profile desktop add --allow-build=@jackwener/opencli dsh-reference-anything
```

pnpm 11 默认拦截依赖的安装脚本。`--allow-build` 只放行 OpenCLI 的脚本，插件用它来读取网页对话。

也可以直接从 [DSH 社区插件市场](https://dshmarket.com/zh/p/Chael-Chael/dsh-reference-anything/)安装。

</details>

## 使用

输入 `@`，选中对话或文件，按 `Enter` 插入引用，再写下你的问题。

> `@登录问题修复` 先别急着修第四次。前三次我们到底测了什么？

同一工作目录下的本地 Agent 对话，可以直接让 DSH 查找，无需先 `@`。详见[读取范围](#隐私)。

### 按来源搜索

在 `@` 后输入快捷词，限定搜索范围。

| 输入 | 找到什么 |
| --- | --- |
| `@codex:` | Codex 的历史对话 |
| `@chatgpt:缓存` | 与“缓存”有关的 ChatGPT 对话 |
| `@file:README` | 工作区里匹配「README」的文件和文件夹 |
| `@drive:` | 已连接的网盘文件 |
| `@agent:` / `@chat:` | 全部本地 Agent 对话 / 全部网页 AI 对话 |

快捷词可以在设置里修改。关键词紧跟冒号，输入空格会关闭菜单。

### 引用或导入本地对话

选中本地对话后，按 `Enter` 在当前会话中引用，或按 `Tab` 选择 **导入**，在 DSH 里接着聊。

只有导入需要另装 [Chat Import](https://github.com/Nwflower/dsh-chat-import) `0.27.3` 或更新的兼容版本。

![按 Tab 打开导入选项，把本地历史对话导入 DSH 继续聊；使用虚构数据](./docs/release/0.5.0/demos/agent-import.gif)

### 浏览和引用文件夹

选中文件夹后，按 `Tab` 进入目录，按 `Enter` 引用整个文件夹。

![在 @ 菜单中按 Tab 进入子目录，按 Enter 引用文件夹](./docs/release/0.5.0/demos/folders.gif)

### 自定义 `@` 菜单

在设置里拖动分组调整顺序，点 × 隐藏分组，也可以修改每组显示的条数。

![在设置页拖动排序、移除和加回分组、修改每组条数；使用示例内容](./docs/release/0.6.0/demos/settings-menu.gif)

## 支持的来源

| 来源 | 能引用什么 | 怎么接入 |
| --- | --- | --- |
| 本地 Agent 对话 | Claude Code、Codex、Cursor、Gemini CLI 等 38 种 | 自动识别，无需登录 |
| 网页 AI 对话 | ChatGPT、Claude、Gemini、DeepSeek、Grok、Kimi、Qwen、千问、豆包 | [连接平台](#连接网页-ai-对话) |
| 网盘文件 | OneDrive、阿里云盘、百度网盘、夸克、Google Drive 等 | [连接网盘](#连接网盘) |
| DSH 内容 | 工作区文件、历史会话、命令、Skills、已安装的插件 | 无 |

<details>
<summary>对，38 种。点开看名单。</summary>

Claude Code、Codex、Cursor、Gemini CLI、Antigravity、Reasonix、opencode、mimocode、zcode、Grok Build、OpenClaw、Pi、Hermes、Kimi、Kilo Code、Qoder、ChatGPT 导出、WorkBuddy、Qwen Code、Continue、Cline、Goose、DSH 4、Zed、Crush、Teleagent、Trae Work、Vibe、DSH、oh-my-pi、Copilot VS Code、Copilot CLI、豆包桌面版、CodeBuddy Code、CodeArts、openCoWork、Cherry Studio、jcode。

- Claude Code 和 Codex 用真实对话验证过。其他格式主要用测试样例验证，兼容性可能随工具版本变化。
- Cherry Studio 和 jcode 默认关闭，用到时在设置里打开。
- 豆包桌面版只能引用正文已缓存到本机的对话。

</details>

### 连接网页 AI 对话

1. 在浏览器里登录你要用的平台。
2. 在 DSH 打开 **设置 → 引用万物**，在「网页端 AI 对话」一行点 **连接平台**。
3. 选好平台，点 **一键安装**。
4. 按提示安装浏览器扩展。回到设置页，点 **重新检查**，然后开始同步。

**用 DeepSeek 或 Kimi，还得一直开着浏览器吗？** 点 **连接账号** 后就不用了。这一步可选，跳过的话，读取对话时需要开着浏览器。

Qwen、千问和豆包必须点 **连接账号**。目前 Qwen 和千问只支持普通历史对话，豆包只读取最近一页。

卡在哪一步了？看看[详细安装说明](./docs/guide_zh-CN.md#可选连接网页-ai-对话)。

### 连接网盘

在设置页找到「网盘文件」，点 **连接网盘**。插件通过 OpenList 只读访问网盘。连好后敲 `@drive:` 就能逛目录了。

## 隐私

**模型能看到什么？** DSH 会把你引用的内容随消息一起发给当前使用的模型。

**没 `@` 的内容，DSH 也能读吗？** 只有同一工作目录下的本地 Agent 对话可以免 `@` 读取。其他内容需要你先用 `@` 选中。关闭某个来源后，插件也会拒绝对旧引用的新读取请求。

**会改动原来的对话或文件吗？** 不会。引用只读。导入对话是单独的操作，默认需要你确认。

**本机会存什么？** 网页对话默认只保存标题等索引信息，用到时才读取正文。你也可以选择把正文存到本机。连接账号后，插件把登录凭据存入系统密钥库，不会写进明文文件。

## 更多

- [各来源怎么搜、数据存在哪儿、模型怎么读取引用](./docs/guide_zh-CN.md)
- [v0.6.0 发布说明](./docs/release/0.6.0/README.md) · [全部更新记录](./docs/release/history_zh-CN.md)
- [还有什么是你想 `@` 却没法 `@` 的？][github-issues-link]

DSH 还在 Beta 阶段，接口偶尔会变。更新后有功能失灵？[提个 Issue][github-issues-link]，带上 DSH 和插件的版本号。

<details>
<summary>Roadmap</summary>

- [x] 引用其他本地 Agent 的历史对话
- [x] 把本地对话导入 DSH 接着聊
- [x] 通过 OpenList 引用网盘文件
- [ ] 在插件里管理网盘文件（开发中，目前只读）
- [ ] 增加关键词匹配规则，尤其是搜文件时能指定要包含或排除哪些内容
- [ ] 接入更多 AI 对话平台
- [ ] 让网页对话在后台安静地同步
- [ ] 引用正在打开的应用窗口或浏览器窗口
- [ ] 跨来源搜全文或按语义搜索，显示命中片段，结果一起排序（P0）
- [ ] 自动检测来源、断线重连、隔离不同账号，并显示同步状态（P1）
- [ ] 接手本地 Agent 的任务时，可以一并带上目标、关键文件和未完成事项（P2）
- [ ] 显示引用的来源、时间和范围，支持过滤敏感内容、清理本地缓存（P2）
- [ ] 这行留给你。[来提个想法][github-issues-link]。

</details>

## 致谢与许可

感谢 [Nwflower/dsh-chat-import](https://github.com/Nwflower/dsh-chat-import)（MIT）。本地 Agent 对话的扫描和解析代码改编自这个项目。文件和会话引用交给 DSH 官方的 `@deepseek-ai/dsh-file-reference` 和 `@deepseek-ai/dsh-session-reference` 处理。网页对话通过 [OpenCLI](https://github.com/jackwener/opencli)（Apache-2.0）连接。

Reference Anything 使用 [MIT 许可证](./LICENSE)，第三方声明见 [NOTICE.md](./NOTICE.md)。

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
