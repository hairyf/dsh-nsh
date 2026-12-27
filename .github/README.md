# 桌面构建与发布

- **试构建**：在 Actions 手动运行 [Test desktop builds](workflows/build-test.yml)，选择平台、`standard` / `offline` / `all` 和可选版本 `X.Y.Z`（默认取 `nsh.json`）。只生成当前运行的 artifacts，不发布。
- **正式发布**：从默认分支历史中的已审核提交推送新标签 `vX.Y.Z`。请用仓库规则限制发布标签的创建、修改和删除。[Release desktop](workflows/release.yml) 并行调用普通和 [Offline](workflows/release-offline.yml) 构建，按标签指向的提交及本次运行的目录、文件名、数量和大小校验，全部通过才上传到同一草稿，复核后公开。失败时重跑原工作流；自动重跑不覆盖已公开的版本。
- **单独补发 Offline**：对已有 10 个普通包的已公开版本运行 `gh workflow run release-offline.yml --ref v1.2.3`（替换为实际标签）。必须从该标签运行，不能从分支指定其他版本。只上传或替换 4 个离线包，不改普通包和发布说明；与正式发布共用同一标签写锁。

文件名前缀为 `DSH.NSH_X.Y.Z.`，下表列出后缀。每个 artifact 按 `<standard|offline>-<linux|macos|windows>-<x64|arm64>` 命名，文件直接放在其根目录。

| 平台    | 普通版（10 件）                                                | Offline（4 件）                          |
| ------- | -------------------------------------------------------------- | ---------------------------------------- |
| Linux   | `amd64.AppImage`、`amd64.deb`、`aarch64.AppImage`、`arm64.deb` | x64：`Offline.deb`                       |
| macOS   | `aarch64.dmg`、`x64.dmg`                                       | `Offline.aarch64.dmg`、`Offline.x64.dmg` |
| Windows | `x64.exe`、`x64.msi`、`arm64.exe`、`arm64.msi`                 | x64：`Offline.exe`                       |

在仓库根目录运行 `node --test .github/actions/release/release.test.mjs` 可离线验证发布逻辑，不会访问或修改 GitHub。

## TUI（npm）

[TUI](../packages/tui/README.md) 以 `dsh-nsh` 单独发布到 npm，不计入以上 14 件。命令入口是 [bin/index.js](../packages/tui/bin/index.js)，打包与发布脚本位于 [scripts/tui](scripts/tui/)。

在仓库根目录运行 `bun install --frozen-lockfile`，再运行 `bun run --filter dsh-nsh test`，只验证 TUI 的 npm 包，不运行私有根包 `dsh-nsh-monorepo` 的测试，也不会发布。
