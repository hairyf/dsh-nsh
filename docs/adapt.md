# DSH NSH plugin adaptation

[English](#english) · [中文](#中文) · [AGENTS.md](../AGENTS.md) · [NSH extensions](extensions.md)

## English

[Request an adapter](https://github.com/hairyf/dsh-nsh/issues/new?template=feature_request.yml) under **插件与内核适配**. Include the plugin URL, version, platform, entry point and intended action. Redact screenshots.

1. Check the license. Record the source and revision in `meta.md`. For updates, port the diff. Compare upstream UI, dialogs, API calls and permissions on each platform.
2. Keep code and tests in `plugins/adapt/<directory>/`. Preserve the saved ID and package name independently of the directory. Share state and RPC between App and TUI. Add only generic hooks in `client/`.
3. Register [as in Sidechat](#sidechat). Track installation, enablement, configuration and availability separately. Remove entries, cancel subscriptions and discard late responses on disable, uninstall or device switch.
4. Run the [checks](#checks). Compare light and dark themes at matching sizes on desktop, narrow windows, mobile and TUI. Exercise the main action, cancel, reopen and retry. Report the revision, gaps, simulated and device results and untested cases.

## 中文

[申请适配](https://github.com/hairyf/dsh-nsh/issues/new?template=feature_request.yml)时选「插件与内核适配」，提供插件链接、版本、平台、入口和预期操作。截图请脱敏。

1. 核对许可，在 `meta.md` 记录上游来源和版本或提交号。更新时只同步差异。逐平台对照界面、弹窗、接口和权限。
2. 代码和测试放在 `plugins/adapt/<目录>/`。保留原插件 ID 和真实包名，两者独立于目录名。App 和 TUI 共用状态与 RPC，`client/` 只补通用扩展点。
3. 参照[旁问](#sidechat)注册。分别判断安装、启用、必配项与可用性。禁用、卸载或换机时移除入口、取消订阅并丢弃过期响应。
4. 运行[检查](#checks)。在桌面、窄窗、移动端和 TUI 同尺寸对照深浅主题，实测主操作、取消、重开和重试。PR 写明版本、差异、模拟结果、真机结果和未测项。

## Sidechat

| [Source · 来源](../plugins/adapt/sidechat/meta.md) | [Registry · 注册](../plugins/registry/) |
| --- | --- |
| [meta.ts](../plugins/adapt/sidechat/meta.ts) · `id`, `packageName`, `icon`, `title` / `description` (zh, en) | [catalog.ts](../plugins/registry/catalog.ts) |
| [rpc.ts](../plugins/adapt/sidechat/rpc.ts) + [setup.ts](../plugins/adapt/sidechat/setup.ts) · `/btw` | [runtime.ts](../plugins/registry/runtime.ts) |
| [App](../plugins/adapt/sidechat/app/index.tsx) · launcher + tab | [app.ts](../plugins/registry/app.ts) |
| [TUI](../plugins/adapt/sidechat/tui/index.tsx) · side panel | [tui.ts](../plugins/registry/tui.ts) |
| [Rust](../plugins/adapt/sidechat/server/service.rs) | [service.rs](../plugins/registry/service.rs) |

## Checks

```sh
bun run typecheck
bun run test:plugins
bun run test:native
```
