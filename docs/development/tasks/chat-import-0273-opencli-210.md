# Chat Import 0.27.3 与 OpenCLI 2.1.0 同步

- 用户目标（2026-12-29）：同步 Chat Import 和 OpenCLI 到最新版本。
- 状态：Chat Import 已到最新 0.27.3；OpenCLI 到 2.1.0，最新的 2.2.0 需先改造适配器安装方式（见下）。

## 改动
- `vendor/chat-import-reader/` 由 `npm run vendor:sync` 从 npm 0.27.3 重新生成。带来豆包 2.35+ 字段变化、OpenClaw 工具调用、CodeArts 子代理过滤等读取修复。
- 新来源 Cherry Studio、jcode：默认关闭（不在 `DEFAULT_ENABLED_AGENTS`），并加入 `AGENTS_NEWER_THAN_0_5_2`，不写进 0.5.2 会读的共享设置。
- 不接 Trae CN：数据库加密，要用户自备密钥，上游读取时会把解密后的聊天写到临时文件，违反内置读取器只读的约定。生成脚本里显式排除。
- 导入最低版本提高到 0.27.3：新来源需要 0.26.8，DSH 0.4.0 需要 0.27.0，0.27.1 修复扫描整个家目录导致宿主崩溃，0.27.3 修复重新导入误建副本。
- OpenCLI 依赖固定 2.1.0；`MIN_OPENCLI_VERSION` 保持 2.0.3，指定外部旧版本的用户不受影响。

## 为什么不是 OpenCLI 2.2.0
上游 #3075 删除了 `opencli plugin`，网页对话适配器靠它安装、更新和检查。直接升级时，用假可执行文件的单元测试仍全部通过，但适配器无法安装或加载，相关命令都报 `Unknown command`。`tests/opencli-adapter-install.spec.ts` 会用随包 OpenCLI 真实安装一次来拦住。

影响范围按读取方式区分：
- ChatGPT、Claude、Gemini、Grok 只能经适配器读取，会失效。
- DeepSeek、Kimi 用系统密钥库里保存的登录凭证直连，只失去凭证失效时的浏览器兜底。
- 千问（国际版、国内版）、豆包只走直连，不依赖适配器。
- 首次连接和凭证续期用 OpenCLI 的 `Page` 接口，2.2.0 仍有这些方法，未实测。

另一条路是让剩下四家也改为保存凭证直连，之后不再需要适配器：见[方案](../../ideas/web-chat-token-first.md)和[探测记录](../../../scripts/README-web-chat-host-probe.md)（2026-10-16 ChatGPT、Grok、Gemini 直连取样成功，Claude 未测）。

若保留适配器，升级前要做：
- [ ] 适配器改放 `<配置目录>/clis/`，安装、更新、版本检查不再依赖 `plugin` 命令；同时兼容仍有该命令的外部旧版本。
- [ ] 迁移已装在 `~/.opencli/plugins/dsh-chat-history` 的用户。
- [ ] 用真实登录的浏览器验收六个平台的列表与正文，并确认浏览器扩展版本。

## 证据
- 类型检查通过；vitest 1478 passed / 2 skipped。
- 新旧扫描器在本机真实数据上只读对比：11 种来源共 1,368 条，丢失 0、新增 0。
- OpenCLI 2.1.0 在独立 `OPENCLI_CONFIG_DIR` 中安装适配器，六个平台命令均可加载。

## 未测
- 网页对话真实抓取（守护进程和浏览器未连接）。
- Cherry Studio、jcode 的真实数据（本机没有，只有合成样例）。
- 导入到 Chat Import 0.27.3 的实际操作。
