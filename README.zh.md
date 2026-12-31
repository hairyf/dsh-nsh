<p align="center">
  <img src="docs/assets/hero.gif" alt="DSH NSH" width="100%" />
</p>

<p align="center">
  面向本地与远程会话的原生 <a href="https://github.com/deepseek-ai/deepseek-harness">DeepSeek Harness</a> 客户端，支持 DS Bot 群聊和终端界面。
</p>

<p align="center">
  <a href="#电脑端"><img src="docs/assets/platforms/windows.svg" alt="Windows" /></a>
  <a href="#电脑端"><img src="docs/assets/platforms/macos.svg" alt="macOS" /></a>
  <a href="#电脑端"><img src="docs/assets/platforms/linux.svg" alt="Linux" /></a>
  <a href="#移动端"><img src="docs/assets/platforms/android.svg" alt="Android" /></a>
  <a href="#移动端"><img src="docs/assets/platforms/ios.svg" alt="iOS" /></a>
  <a href="#终端"><img src="docs/assets/platforms/tui.svg" alt="TUI" /></a>
</p>

<p align="center">
  <a href="#下载">下载</a> · <a href="#文档">文档</a> · <a href="README.md">English</a> · <b>简体中文</b>
</p>

<p align="center">
  <img src="docs/assets/showcase.webp" alt="电脑上的代码审查、手机会话、平板上的 Bot 群聊，以及 CMD 窗口中的代码差异与测试结果" width="100%" />
</p>
<p align="center"><sub>Atlas 演示数据。手机、平板为 Windows 下的响应式预览，终端为 Windows Terminal 的命令提示符标签页。</sub></p>

## DS Bot 群聊

<img src="docs/assets/gallery/bot.webp" alt="Atlas Search 群聊：Aria 请 Finn 分享测速结果，Nova 核查边界情况" width="100%" />

在主机上启用 [DS Bot](plugins/builtin/bot/meta.md) 后，群聊与经典模式共用连接，各自保留草稿。

## 模型与提供商

无论在本机运行还是连接已配对的电脑，都可以在「设置」中选择提供商，再按「模型」或「提供商」分组查找并切换模型。

<img src="docs/assets/models.webp" alt="提供商设置与模型选择器" width="100%" />

<details>
<summary>新会话首页 · 桌面、手机与终端</summary>

<img src="docs/assets/gallery/home.webp" alt="桌面和手机布局的新会话首页" width="100%" />

<a href="docs/assets/screens/tui-home.png"><img src="docs/assets/gallery/terminal.webp" alt="Windows Terminal 中的新会话首页" width="100%" /></a>

原图：[桌面](docs/assets/screens/desktop-home.png) · [手机](docs/assets/screens/phone-home.png) · [终端](docs/assets/screens/tui-home.png)

</details>

<details>
<summary>操作示例 · 代码审查、群聊与测试</summary>

### 审查改动

在对话里提出修改要求，再打开「审查」。选中一个文件，就能对照会话查看代码差异，逐行添加评论。

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/workspace.png" />
    <img src="docs/assets/workspace.webp" alt="在会话旁打开审查面板，查看文件改动" width="100%" />
  </picture>
</p>

<p align="center">
  <a href="docs/assets/screens/chat.png"><img src="docs/assets/gallery/chat.webp" alt="打开审查前的对话" width="49%" /></a>
  <a href="docs/assets/screens/desktop.png"><img src="docs/assets/gallery/desktop.webp" alt="会话旁的文件改动列表" width="49%" /></a>
</p>

<p align="center">
  <a href="docs/assets/screens/review.png"><img src="docs/assets/gallery/review.webp" alt="逐行查看代码差异" width="49%" /></a>
  <a href="docs/assets/screens/bot.png"><img src="docs/assets/gallery/bot.webp" alt="DS Bot 中的 Atlas Search 群聊" width="49%" /></a>
</p>

<img src="docs/assets/gallery/tests.webp" alt="手机会话与 Windows Terminal 中的测试结果" width="100%" />

原图：[手机](docs/assets/screens/phone.png) · [平板](docs/assets/screens/tablet.png) · [终端](docs/assets/screens/cmd.png)

</details>

<details>
<summary>浏览器操控 · 站点授权与随时停止</summary>

<img src="docs/assets/browser.webp" alt="站点授权提示、浏览器代理运行时的指针与停止按钮" width="100%" />

</details>

<details>
<summary>超级代理 · 桌面端工单看板</summary>

<img src="docs/assets/supermesh.webp" alt="超级代理的任务图表与工单进度" width="100%" />

</details>

终端里用 `/resume` 继续会话，按 `Ctrl+B` 开关侧栏。启用[第三方内核](plugins/builtin/kernel/meta.md)后，`/kernel` 只切换当前会话的内核。

想用的插件还没适配？欢迎[提 Issue](https://github.com/hairyf/dsh-nsh/issues/new?template=feature_request.yml)，附上插件链接和使用场景，或[提交 PR](https://github.com/hairyf/dsh-nsh/compare)。

## 下载

### 电脑端

在 [GitHub Releases](https://github.com/hairyf/dsh-nsh/releases) 查看安装包。首次启动时会自动下载缺少的依赖。需要断网安装时选 **Offline 版**，内含 DeepSeek Harness、Node.js 和 pnpm。使用云端模型仍需联网。

| 平台 | 普通版 · x64 和 ARM64 | Offline 版 |
| --- | --- | --- |
| Windows | `.exe` 或 `.msi` | `Offline.exe` · x64 |
| macOS | `.dmg` | `Offline.x64.dmg` · Intel，`Offline.aarch64.dmg` · Apple 芯片 |
| Linux | `.AppImage` 或 `.deb` | `Offline.deb` · x64 |

### 移动端

在 [GitHub Releases](https://github.com/hairyf/dsh-nsh/releases) 查看对应版本的附件。

- **Android** — `DSH.NSH_X.Y.Z.apk` 覆盖 `arm64-v8a` 和 `x86_64`。可选择「在手机上运行」，也可粘贴电脑「设备」页的配对链接。
- **iOS** — `DSH.NSH_X.Y.Z.unsigned.ipa` 适用于 arm64 真机。安装前须自行签名内嵌框架、扩展和主应用。选择「在手机上运行」即可使用内置引擎，也可配对电脑。

想在 DSH 官方客户端中连接？你可以通过安装 `dsh-nsh-link` 实现：

```sh
dsh plugin --profile web add dsh-nsh-link
```

> [从源码运行](#开发)可用 `bun run dev:android` 或 `bun run dev:ios`（需 macOS 和 Xcode）。iOS 开发宿主支持配对电脑，使用内置引擎需[打包真机版](docs/apple-signing.md)。

### 终端

可用以下命令安装。需要 Node.js 18+，适用于 Windows、macOS 和 Linux（glibc）的 x64 或 ARM64 环境：

```sh
npm install -g dsh-nsh@alpha --include=optional
dnsh # 或 dsh-nsh
```

> 用 `bun run dev:tui` [从源码启动](#开发)。[TUI 包](https://www.npmjs.com/package/dsh-nsh)

## 文档

[扩展开发、挂载点与开发者认证](docs/extensions.md)

[命令与快捷键](docs/commands.md) · [macOS 和 iOS 签名](docs/apple-signing.md) · [演示视频制作指南](packages/video/README.md) · [架构](docs/architecture.md)

## 开发

安装 [NSH 0.11.1](https://github.com/longbridge/nsh/releases/tag/v0.11.1)、[Rust](https://rustup.rs/) 和 [Bun](https://bun.sh/)，在仓库根目录运行：

```sh
bun install --frozen-lockfile
bun run typecheck
bun run dev
```

<details>
<summary>源码结构、独立服务与验证命令</summary>

[应用](client/app/)与 [TUI](client/tui/) 通过[原生桥接](crates/dsh-native/)共用 [Rust 后端](server/)。[内置扩展](plugins/builtin/)与[外部插件](examples/extension/)共用 [Cordis 宿主](client/inject/cordis.ts)。详见[发布工作流](.github/workflows/release.yml)和 [TUI 打包指南](packages/dsh-nsh/packaging.md)。

运行 `bun run screenshots` 更新 [README 截图](docs/screenshots.md)。

提供商和模型预设来自 `model-bank`。在 [config/providers.ts](config/providers.ts) 按上游 ID 新增或覆盖提供商、模型和能力。修改配置或用 `bun add --exact model-bank@<版本>` 升级依赖后，运行 `bun scripts/check-provider-data.ts` 重新生成目录。加 `--check` 可离线校验目录和[品牌图标](client/app/features/providers/brand-assets.ts)。

```sh
# 独立服务（127.0.0.1:4820，配置档 nsh）
cargo run -p dsh-nsh-server -- serve --auto-dsh

# 环境诊断与验证
cargo run -p dsh-nsh-server -- doctor
cargo test --locked --workspace
bun run test
bun run lint
bun run build
```

</details>

贡献代码前请先阅读 [AGENTS.md](AGENTS.md)。如何记录上游版本、注册入口及完成测试，见[插件适配指南](docs/adapt.md#中文)。

## 致谢与许可

DSH NSH 是基于 [NSH](https://github.com/longbridge/nsh) 的独立社区客户端。

应用和终端界面分别参考了 [DSH Go](https://github.com/ccch1mneyyy/dsh-Go) 和 [dsh-TUI](https://github.com/ccch1mneyyy/dsh-TUI)，Bot 模式改编自 [DS Bot](https://github.com/Fei-Craft/DS-Bot)。

感谢这些项目的贡献者。

[AGPL-3.0-only](LICENSE) © Hairyf。`@dsh-nsh/extensions` 类型声明采用 [MIT 许可](packages/extensions/LICENSE)。

第三方声明：[NSH Gallery](client/components/gallery-ui/NOTICE.md) · [DS Bot](plugins/builtin/bot/NOTICE.txt) · [提供商图标](client/app/features/providers/brand-NOTICES.txt)。
