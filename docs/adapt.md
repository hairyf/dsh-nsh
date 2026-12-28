# DSH NSH plugin adaptation

[English](#english) · [中文](#中文)

## English

**Missing a plugin?** [Open a feature request](https://github.com/hairyf/dsh-nsh/issues/new?template=feature_request.yml) and select **插件与内核适配**. Include the plugin link and version, your platform, where you’d open it and what you want to do. Redact secrets from screenshots.

To contribute an adapter, follow [AGENTS.md](../AGENTS.md). Sidechat shows how one plugin serves both clients:

1. **Check upstream.** Verify the license and record the source and version or commit in [meta.md](../plugins/adapt/sidechat/meta.md). For updates, compare the recorded revision with the target and port only the changes. Walk through the upstream UI, including follow-up dialogs, and check API calls, permissions and entry points on each target platform.
2. **Keep plugin code together.** Put logic, configuration and tests under `plugins/adapt/<directory>/`. Keep the host package name and saved plugin ID independent of the directory name. Share [protocols](../plugins/adapt/sidechat/rpc.ts) and [state handling](../plugins/adapt/sidechat/setup.ts) between `app/` and `tui/`. If a hook is missing, add a generic one in `client/`, never a plugin import or ID check.
3. **Add metadata.** In [meta.ts](../plugins/adapt/sidechat/meta.ts), set `id`, the actual `packageName`, bilingual `title` and `description`, and `icon`. Add the metadata to [catalog.ts](../plugins/registry/catalog.ts), which matches packages by name.
4. **Register entry points.** Use the [App](../client/inject/app-types.ts) and [TUI](../client/inject/tui-types.ts) contracts for `mountPoints` and handlers. Sidechat registers its [launcher and tab](../plugins/adapt/sidechat/app/index.tsx) in [app.ts](../plugins/registry/app.ts), its [side panel](../plugins/adapt/sidechat/tui/index.tsx) in [tui.ts](../plugins/registry/tui.ts) and `/btw` in [runtime.ts](../plugins/registry/runtime.ts). Register [plugin services](../plugins/adapt/sidechat/server/service.rs) in [service.rs](../plugins/registry/service.rs).
5. **Match the upstream layout and interactions.** Use only official NSH controls or controls from official examples. Track installation and enablement, required configuration and current availability separately. On disable, uninstall or device switch, remove stale entries, unsubscribe and ignore late responses.

**Before opening a PR**, run `bun run typecheck`, `bun run test:plugins` and `bun run test:native` (App and TUI) from the repository root. Compare both UIs at the same size in light and dark themes. Test the main action, cancellation, reopening and retries on desktop, in narrow windows, on mobile and in the TUI as applicable. Report the upstream revision, remaining differences, simulated and real-device results, and anything untested.

## 中文

**想用的插件还没适配？** [提功能建议](https://github.com/hairyf/dsh-nsh/issues/new?template=feature_request.yml)，适用范围选「插件与内核适配」。附上插件链接和版本，说明在哪个平台、从哪里进入、想完成什么操作。截图请先脱敏。

贡献适配代码前先读 [AGENTS.md](../AGENTS.md)。以旁问（Sidechat）为例：

1. **核对上游。** 确认许可，在 [meta.md](../plugins/adapt/sidechat/meta.md) 记录来源和包版本或提交号。更新时先对比已适配版本与目标版本，只同步差异。实际走一遍上游界面和后续弹窗，核对各目标平台的入口、接口调用和权限要求。
2. **集中维护插件代码。** 业务逻辑、配置和专属测试放在 `plugins/adapt/<目录>/`。目录名独立于包名和已保存的插件 ID。`app/` 与 `tui/` 共用[协议](../plugins/adapt/sidechat/rpc.ts)和[状态处理逻辑](../plugins/adapt/sidechat/setup.ts)。缺少扩展点时，在 `client/` 补通用能力，不导入具体插件或判断插件 ID。
3. **填写元数据。** 在 [meta.ts](../plugins/adapt/sidechat/meta.ts) 填写 `id`、真实包名 `packageName`、中英文 `title` 和 `description` 及 `icon`。把元数据加入按包名匹配的 [catalog.ts](../plugins/registry/catalog.ts)。
4. **注册入口。** 按 [App](../client/inject/app-types.ts) 和 [TUI](../client/inject/tui-types.ts) 的扩展协议声明 `mountPoints` 和处理函数。旁问在 [app.ts](../plugins/registry/app.ts) 注册[启动入口和标签页](../plugins/adapt/sidechat/app/index.tsx)，在 [tui.ts](../plugins/registry/tui.ts) 注册[侧面板](../plugins/adapt/sidechat/tui/index.tsx)，在 [runtime.ts](../plugins/registry/runtime.ts) 注册 `/btw` 命令。[插件服务](../plugins/adapt/sidechat/server/service.rs)的入口在 [service.rs](../plugins/registry/service.rs) 注册。
5. **还原上游布局和交互。** 只用 NSH 官方控件或官方案例控件。区分安装启用、配置完整和当前可用。插件禁用、卸载或切换设备时，移除旧入口、取消订阅并丢弃过期响应。

**提交 PR 前**，在仓库根目录运行 `bun run typecheck`、`bun run test:plugins` 和 `bun run test:native`（App 和 TUI）。在相同视口下对照上游检查深浅主题，按适用范围在桌面、窄窗、移动端和 TUI 实测核心操作、取消、重新打开和失败重试。PR 写明上游版本、尚存差异、模拟测试结果、真机结果及未验证项。
