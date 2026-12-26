<p align="center">
  <a href="README.md">English</a> · <b>简体中文</b> · <a href="docs/architecture.md">架构文档</a> · <a href="docs/commands.md">命令与快捷键</a> · <a href="docs/parity-matrix.md">功能对齐清单</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="assets/logo-light.svg" />
    <img src="assets/logo-dark.svg" alt="dsh-nsh" width="420" />
  </picture>
</p>

<p align="center">
  基于 NSH 混合模式与统一 Rust 后端打造的 DeepSeek Harness 原生客户端，覆盖 <b>Windows</b>、<b>macOS</b>、<b>Linux</b>、<b>Android</b> 与 <b>Terminal (TUI)</b>。
</p>

<p align="center">
  <img src="https://img.shields.io/badge/NSH-0.11.0-111111?style=flat-square" alt="NSH 0.11.0" />
  <img src="https://img.shields.io/badge/Rust-2024-111111?style=flat-square" alt="Rust 2024" />
  <img src="https://img.shields.io/badge/全平台-Win%20%7C%20macOS%20%7C%20Linux%20%7C%20Android%20%7C%20TUI-111111?style=flat-square" alt="全平台支持" />
  <img src="https://img.shields.io/badge/License-MIT-111111?style=flat-square" alt="MIT 协议" />
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/hero-light.png" />
    <img src="docs/assets/hero-dark.png" alt="dsh-nsh 桌面端运行截图" width="100%" />
  </picture>
</p>

## 核心特性

- **统一 Rust 后端。** `server/` (`dsh-nsh-server`) 通过 `crates/dsh-native` 原生嵌入桌面与终端客户端，同时在 `4820` 端口提供 HTTP 与 WebSocket 服务供 Android 和远程设备连接。
- **两套原生平台界面。** `client/app/app.tsx` 对齐 `dsh-go`，提供可折叠会话侧栏、居中阅读流、浮动输入框与 8 标签会话详情抽屉。`client/tui/app.tsx` 对齐 `dsh-tui`，提供终端启动台、底部锚定对话流、右侧 `TimelineRail`、三行状态栏与 `Ctrl+B` 九标签分栏。
- **零配置启动 DeepSeek Harness。** 默认使用 `profile nsh`，自动检测本机 `dsh` 可执行文件，缺失时自动从 PyPI 下载并校验独立运行时包。
- **原生黑白极简风格。** 通过 `theme.json` 保留 NSH 原生组件样式，仅将强调色切换为纯反色（暗色为白，亮色为黑），不包含宠物、动漫形象或自定义主题包。

## 快速开始

```sh
# 运行桌面端应用 (Windows / macOS / Linux)
pnpm run dev

# 运行终端客户端 (--target tui)
pnpm run dev:tui

# 启动独立统一后端服务 (默认 127.0.0.1:4820, profile nsh)
cargo run -p dsh-nsh-server -- serve --auto-dsh

# 运行环境诊断
cargo run -p dsh-nsh-server -- doctor
```

<h3 align="center">同源后端驱动的键盘优先终端界面</h3>
<p align="center">
  启动台、流式对话流、右侧 <code>TimelineRail</code>、<code>Ctrl+B</code> 九标签侧边分栏、<code>Alt+Z</code> 面板缩放、五段式上下文进度条与实时 TPS 曲线。
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/tui-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/tui-light.png" />
    <img src="docs/assets/tui-dark.png" alt="dsh-nsh 终端运行截图" width="100%" />
  </picture>
</p>

<h3 align="center">远程设备、定时任务、MCP、插件与自定义提供商</h3>
<p align="center">
  集中管理 SSH 主机、移动端配对码、Cron 定时任务、MCP 连接器、插件市场、交互式终端与 OpenAI / Anthropic 自定义模型渠道。
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/devices-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/features-light.png" />
    <img src="docs/assets/devices-dark.png" alt="dsh-nsh 设备与功能中心" width="100%" />
  </picture>
</p>

## 目录结构

| 路径 | 职责 |
| --- | --- |
| `nsh.json` | 根目录统一 NSH 清单，由 `client/app` 与 `client/tui` 共同复用。 |
| `client/app/` | 独立的 `dsh-go` 风格桌面端与 Android 应用（`client/app/app.tsx`）。 |
| `client/tui/` | 独立的 `dsh-tui` 风格全屏终端客户端（`client/tui/app.tsx --target tui`）。 |
| `client/components/` | 仅保留双方复用的底层内容区块（`diff-view-card.tsx`、`dsh-ui-card.tsx`、`interaction-cards.tsx`、`terminal-pane.tsx`）。 |
| `client/shared/` | 响应式 Signal 状态管理、中英双语词典、斜杠命令匹配与快捷键校验。 |
| `crates/dsh-native/` | NSH 原生模块（`#[native_module("dsh-native")]`），将 `server/` 直接嵌入进程。 |
| `server/` | 统一 Rust 后端（`dsh-nsh-server`）、DSH 协议客户端、三协议转换网关与 CLI。 |
| `theme.json` | 仅覆盖黑白反色强调色的 NSH 原生主题配置。 |

## 验证命令

```sh
# Rust 后端与原生桥接单元测试
cargo test --workspace

# NSH 类型检查、无头测试、终端测试与 QuickJS 字节码构建
pnpm run typecheck
pnpm run test
pnpm run test:tui
pnpm run build

# 代码静态检查
pnpm run lint
```

<details>
<summary>全平台打包命令</summary>

```sh
nsh package client/app/app.tsx --target windows --icon assets/icon.png
nsh package client/app/app.tsx --target macos --icon assets/icon.png
nsh package client/app/app.tsx --target linux --icon assets/icon.png
nsh package client/app/app.tsx --target android --icon assets/icon.png
nsh package client/tui/app.tsx --target tui
```

</details>

## 文档

- [架构设计](docs/architecture.md)
- [命令与快捷键](docs/commands.md)
- [功能对齐矩阵](docs/parity-matrix.md)

## 许可协议

[MIT](LICENSE)
