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

**Reference Anything is an `@` menu plugin for DeepSeek Harness (DSH).** A plan you worked out in Codex, a discussion in ChatGPT, a document on your cloud drive: hand any of them to DSH with `@`, without switching windows to copy and paste.

## Install

The steps are the same on desktop and web:

1. Open **Plugins** in the sidebar and click **Add plugin**.
2. Enter `dsh-reference-anything` and click **Install**.
3. Click **Enable now** when it finishes. If DSH asks for a restart, restart it.

Requires DSH `0.2.0-rc.2` or later. When a new version comes out, update from the plugin's detail page.

<details>
<summary>Other ways to install</summary>

**Ask DSH**: in a Standard mode session, say "Install and enable the dsh-reference-anything plugin."

**Command line**:

```sh
# Web
dsh plugin --profile web add --allow-build=@jackwener/opencli dsh-reference-anything

# Desktop: launch it once, then quit it fully before running this
dsh plugin --profile desktop add --allow-build=@jackwener/opencli dsh-reference-anything
```

pnpm 11 blocks install scripts unless you allow them; `--allow-build` permits only the one from OpenCLI, which web chats use.

**DSH Market**: install from the [community plugin market](https://dshmarket.com/p/Chael-Chael/dsh-reference-anything/).

Desktop and web keep separate plugins, so install it in each one you use.

</details>

## Use

Type `@`, pick an item, press `Enter` to insert it, then write your request:

> `@Cache strategy design` Check this Codex conversation and tell me whether the plan has been implemented.

Add a shortcut after `@` to search one kind of source:

| Type | To find |
| --- | --- |
| `@codex:` | Past Codex conversations |
| `@chatgpt:cache` | ChatGPT conversations about "cache" |
| `@file:README` | Files and folders in your workspace |
| `@drive:` | Files on connected cloud drives |
| `@agent:` / `@chat:` | All local agent chats / all web AI chats |

You can change the shortcuts in Settings. Don't put a space after the colon; a space closes the menu.

### Pick up an earlier conversation

Select a local conversation and press `Tab` to import it into DSH and keep chatting. Importing needs [Chat Import](https://github.com/Nwflower/dsh-chat-import) 0.27.3 or a compatible newer version; referencing does not.

![Press Tab to open the import options and continue a local conversation in DSH; uses mock data](./docs/release/0.5.0/demos/agent-import.gif)

### Browse folders

Press `Tab` to open a folder, or `Enter` to reference the whole folder.

![Press Tab in the @ menu to open a subfolder, then Enter to reference it](./docs/release/0.5.0/demos/folders.gif)

### Arrange the menu your way

The settings page is your `@` menu: drag to reorder, click × to remove a group, and set how many rows each group shows.

![Reorder, remove and restore groups and change the rows per group on the settings page; sample content](./docs/release/0.6.0/demos/settings-menu.gif)

## Sources

| Source | Includes | Before you start |
| --- | --- | --- |
| Local agent chats | 38 sources, including Claude Code, Codex, Cursor and Gemini CLI | No sign-in; detected automatically |
| Web AI chats | ChatGPT, Claude, Gemini, DeepSeek, Grok, Kimi, Qwen, Qianwen, Doubao | [Connect a platform](#connect-web-ai-chats) |
| Cloud drive files | OneDrive, Aliyun Drive, Baidu Netdisk, Quark, Google Drive and more | [Connect a drive](#connect-a-cloud-drive) |
| DSH content | Workspace files, past sessions, commands, Skills, installed plugins | Nothing |

<details>
<summary>All 38 local agent sources</summary>

Claude Code, Codex, Cursor, Gemini CLI, Antigravity, Reasonix, opencode, mimocode, zcode, Grok Build, OpenClaw, Pi, Hermes, Kimi, Kilo Code, Qoder, ChatGPT exports, WorkBuddy, Qwen Code, Continue, Cline, Goose, DSH 4, Zed, Crush, Teleagent, Trae Work, Vibe, DSH, oh-my-pi, Copilot VS Code, Copilot CLI, Doubao Desktop, CodeBuddy Code, CodeArts, openCoWork, Cherry Studio, and jcode.

- Claude Code and Codex have been checked against real transcripts. Other formats are mainly tested with fixtures and may vary by tool version.
- Cherry Studio and jcode are off until you turn them on in Settings.
- Doubao Desktop can only reference conversations whose text is cached on your computer.

</details>

### Connect web AI chats

1. Sign in to the platforms you want in your browser.
2. Open **Settings → Reference Anything**, click **Connect a platform** in the web chats row, choose a platform, then click **One-click setup**.
3. Install the browser extension when prompted, return to Settings, click **Recheck setup**, and start a sync.

Qwen, Qianwen and Doubao also need **Connect account**. It is optional for DeepSeek and Kimi, and lets the plugin read them without a browser open. Qwen and Qianwen currently cover ordinary history only, and Doubao covers its most recent page. If something fails, see the [detailed setup guide](./docs/guide.md#optional-connect-web-ai-chats).

### Connect a cloud drive

Click **Connect a drive** in the cloud drive row in Settings. Drives connect through OpenList, and the plugin does not change files in the cloud.

## Privacy

- **Read-only**: referencing never changes the original conversation or file. Importing is a separate action and asks for confirmation by default.
- **What can be read**: DSH can only read what you reference with `@`. The exception is local agent conversations from the same working directory, which it can read without an `@`. Turning a source off also blocks older references to it.
- **What is stored**: for web chats, only titles and other index data are saved by default, and the text is read when needed. You can choose to store the text on your computer too.
- **Sign-ins**: when you connect an account, the credential goes into your system keyring, never a plaintext file.

Referenced content is sent with your message to the model DSH is using.

## More

- [Detailed guide](./docs/guide.md): how each source works, search rules, the model-facing protocol, and storage
- [v0.6.0 release notes](./docs/release/0.6.0/README.md) · [Full release history](./docs/release/history.md)
- [Report a bug or share an idea][github-issues-link]

DSH is still in Beta. Interface changes may affect some features, and the plugin will be updated to match.

<details>
<summary>Roadmap</summary>

- [x] Support referencing historical conversations from other local agents
- [x] Support continuing referenced local-agent sessions (Continue Session)
- [x] Reference cloud-drive files through OpenList
- [ ] Manage cloud-drive files inside the plugin (in progress; current access is read-only)
- [ ] Support more keyword matching rules, including blacklists and whitelists, especially for file search
- [ ] Support more AI conversation platforms
- [ ] Provide a quieter AI conversation synchronization mechanism
- [ ] Support referencing applications or browser windows currently open on the computer
- [ ] Add cross-source full-text and semantic search with hit snippets and unified ranking (P0)
- [ ] Reduce setup cost for cross-platform sources with auto-detection, reconnect, account isolation, and sync status (P1)
- [ ] Support optionally continuing a referenced local-agent task with goals, key files, and unfinished work (P2)
- [ ] Add provenance, time and scope visibility, sensitive-content filtering, and local-cache cleanup controls (P2)
- [ ] More ideas are welcome in Issues

</details>

## Credits and license

The local agent scanners and parsers are adapted from [Nwflower/dsh-chat-import](https://github.com/Nwflower/dsh-chat-import) (MIT). File and session references use DSH's official `@deepseek-ai/dsh-file-reference` and `@deepseek-ai/dsh-session-reference`. Web chats connect through [OpenCLI](https://github.com/jackwener/opencli) (Apache-2.0).

Released under the [MIT License](./LICENSE). Third-party notices are in [NOTICE.md](./NOTICE.md).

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
