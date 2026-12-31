<a name="readme-top"></a>

<p align="center">
  <img src="./images/readme/hero-en.svg" width="100%" alt="dsh-reference-anything: one @ for them all. Type @ in DeepSeek Harness to reference local agent chats, web AI chats, files and cloud drives." />
</p>

<div align="center">

**English** · [简体中文](./README_zh-CN.md) &nbsp;|&nbsp; [Install](#install) · [Use](#use) · [Sources](#sources) · [Release history](./docs/release/history.md)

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

<img src="./images/demo.gif" alt="dsh-reference-anything demo" width="800" />

</div>

**Reference Anything enhances the built-in `@` menu in DeepSeek Harness (DSH).** Install the plugin and type `@` to search and reference [four kinds of content](#sources).

- **Local agent chats** · Past sessions from 38 sources, including Codex, Claude Code, Cursor, and Gemini CLI
- **Web AI chats** · Conversations from 9 platforms, including ChatGPT, Claude, Gemini, DeepSeek, and Kimi
- **Cloud files** · Files from connected drives such as Google Drive, OneDrive, Baidu Netdisk, Aliyun Drive, and Quark
- **DSH content** · Workspace files and folders, past sessions, commands, Skills, and installed plugins

### Should I use this to manage five coding agents at once?

**No.** You should use an ADE ([Orca](https://orca.dev/), [T3 Code](https://t3.codes/), [Paseo](https://paseo.sh/), [Lody](https://lody.ai/), etc.).

But if you just want DSH to see the spec in Google Drive, the plan in ChatGPT, and the Codex thread where the same bug got “fixed” three times…

…and halfway through copying it all over, you think, *“Why the hell am I the API?”*

Yeah. Same. Install this and type `@`.

## Install

You’ll need DSH `0.2.0-rc.2` or later. The steps are the same on desktop and web. Use both? Install it twice. They keep separate plugins.

1. Open **Plugins** in the sidebar and click **Add plugin**.
2. Enter `dsh-reference-anything` and click **Install**.
3. Click **Enable now**. Restart DSH if prompted.

You can update the plugin from its details page.

<details>
<summary>Other options · Ask DSH, use the terminal, or visit the plugin market</summary>

**Can I just ask DSH to install it?** Yes. In a Standard mode session, say “Install and enable the dsh-reference-anything plugin.”

**Prefer the terminal?**

```sh
# Web
dsh plugin --profile web add --allow-build=@jackwener/opencli dsh-reference-anything

# Desktop: launch it once, then quit it fully before running this
dsh plugin --profile desktop add --allow-build=@jackwener/opencli dsh-reference-anything
```

pnpm 11 blocks dependency install scripts by default. `--allow-build` allows just the one for OpenCLI, which the plugin uses to read web chats.

You can also install it from the [DSH community plugin market](https://dshmarket.com/p/Chael-Chael/dsh-reference-anything/).

</details>

## Use

Type `@`, select a conversation or file, and press `Enter` to insert the reference. Then ask your question.

> `@Login bug fix` Before we fix this a fourth time, what did we actually test the first three times?

You can ask DSH to find local agent chats from the same working directory without using `@` first. See [Privacy](#privacy) for details.

### Search by source

Type a shortcut after `@` to narrow your search.

| Type | To find |
| --- | --- |
| `@codex:` | Past Codex conversations |
| `@chatgpt:cache` | ChatGPT conversations about "cache" |
| `@file:README` | Workspace files and folders matching “README” |
| `@drive:` | Files on connected cloud drives |
| `@agent:` / `@chat:` | All local agent chats / all web AI chats |

You can change these shortcuts in Settings. Keep the keyword right after the colon. A space closes the menu.

### Reference or import a local conversation

Select a local conversation and press `Enter` to reference it in your current chat. To continue the conversation in DSH, press `Tab` and choose **Import**.

Only imports require [Chat Import](https://github.com/Nwflower/dsh-chat-import) `0.27.3` or a compatible newer version.

![Press Tab to open the import options and continue a local conversation in DSH; uses mock data](./docs/release/0.5.0/demos/agent-import.gif)

### Browse and reference folders

Select a folder and press `Tab` to open it or `Enter` to reference the whole folder.

![Press Tab in the @ menu to open a subfolder, then Enter to reference it](./docs/release/0.5.0/demos/folders.gif)

### Customize the `@` menu

In Settings, drag groups to reorder them, click × to hide a group, or change how many rows each group shows.

![Reorder, remove and restore groups and change the rows per group on the settings page; sample content](./docs/release/0.6.0/demos/settings-menu.gif)

## Sources

| Source | What you can reference | Setup |
| --- | --- | --- |
| Local agent chats | 38 sources, including Claude Code, Codex, Cursor, and Gemini CLI | Auto-detected. No sign-in. |
| Web AI chats | ChatGPT, Claude, Gemini, DeepSeek, Grok, Kimi, Qwen, Qianwen, Doubao | [Connect a platform](#connect-web-ai-chats) |
| Cloud drive files | OneDrive, Aliyun Drive, Baidu Netdisk, Quark, Google Drive and more | [Connect a drive](#connect-a-cloud-drive) |
| DSH content | Workspace files, past sessions, commands, Skills, installed plugins | Nothing |

<details>
<summary>Yes, 38. Here’s the full list.</summary>

Claude Code, Codex, Cursor, Gemini CLI, Antigravity, Reasonix, opencode, mimocode, zcode, Grok Build, OpenClaw, Pi, Hermes, Kimi, Kilo Code, Qoder, ChatGPT exports, WorkBuddy, Qwen Code, Continue, Cline, Goose, DSH 4, Zed, Crush, Teleagent, Trae Work, Vibe, DSH, oh-my-pi, Copilot VS Code, Copilot CLI, Doubao Desktop, CodeBuddy Code, CodeArts, openCoWork, Cherry Studio, and jcode.

- We tested Claude Code and Codex with real conversations. For the rest, we mostly used test fixtures. Your tool’s version may make a difference.
- Cherry Studio and jcode are off by default. Turn them on in Settings if you use them.
- Doubao Desktop can only reference conversations whose text is cached on your computer.

</details>

### Connect web AI chats

1. Sign in to the platform in your browser.
2. In DSH, open **Settings → Reference Anything**. In the web chats row, click **Connect a platform**.
3. Pick your platform and click **One-click setup**.
4. Install the browser extension when prompted. Back in Settings, click **Recheck setup** and start a sync.

**Do I need to keep the browser open for DeepSeek or Kimi?** Only if you skip **Connect account**. Once you connect your account, the plugin can read those chats with the browser closed.

Qwen, Qianwen, and Doubao require **Connect account**. Qwen and Qianwen currently cover regular chat history only. Doubao only returns the most recent page.

Stuck? The [setup guide](./docs/guide.md#optional-connect-web-ai-chats) walks through the details.

### Connect a cloud drive

In Settings, find the cloud drive row and click **Connect a drive**. The plugin connects through OpenList and only reads your files. Once connected, type `@drive:` to browse.

## Privacy

**What does the model see?** DSH sends the content you reference along with your message to the model you’re using.

**What can DSH read without an `@`?** Only local agent chats from the same working directory. For everything else, the plugin needs you to select the item with `@` first. Turn a source off and the plugin blocks further reads, even through old references.

**Does this change the original?** No. References are read-only. Importing a conversation is a separate action that asks for confirmation by default.

**What gets saved locally?** For web chats, the plugin saves titles and other index data by default and fetches the text when needed. You can opt to store the text locally too. If you connect an account, its credentials go in your system keyring. The plugin never writes them to a plaintext file.

## More

- [How search, storage, and the model’s reference tool work](./docs/guide.md)
- [v0.6.0 release notes](./docs/release/0.6.0/README.md) · [Full release history](./docs/release/history.md)
- [What else should you be able to `@`? Tell us.][github-issues-link]

DSH is still in beta. Its APIs can change. If an update breaks something, [open an issue][github-issues-link] with your DSH and plugin versions.

<details>
<summary>Roadmap</summary>

- [x] Reference past conversations from other local agents
- [x] Import a local conversation and keep chatting in DSH
- [x] Reference cloud files through OpenList
- [ ] Manage cloud files in the plugin (in progress, currently read-only)
- [ ] Give keyword searches more control over what to include or exclude, especially for files
- [ ] Connect more AI chat platforms
- [ ] Sync web chats more quietly in the background
- [ ] Reference an open app or browser window
- [ ] Search across sources by text or meaning, with matching snippets in one ranked list (P0)
- [ ] Detect sources, reconnect automatically, keep accounts separate, and show sync status (P1)
- [ ] Pick up a local agent’s task with the goal, key files, and remaining work already in context (P2)
- [ ] Show the source, time, and scope of each reference, filter sensitive content, and let you clear the local cache (P2)
- [ ] Your idea goes here. [Open an issue][github-issues-link].

</details>

## Credits and license

Thanks to [Nwflower/dsh-chat-import](https://github.com/Nwflower/dsh-chat-import) (MIT) for the code we adapted to scan and parse local agent conversations. DSH’s own `@deepseek-ai/dsh-file-reference` and `@deepseek-ai/dsh-session-reference` handle files and sessions. [OpenCLI](https://github.com/jackwener/opencli) (Apache-2.0) connects web chats.

Reference Anything is [MIT licensed](./LICENSE). See [NOTICE.md](./NOTICE.md) for third-party notices.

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
