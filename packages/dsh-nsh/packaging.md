# DSH NSH TUI · npm

预发布安装：`npm install -g dsh-nsh@alpha --include=optional`（可将 `alpha` 换成 `0.1.0-alpha.1`）。稳定版发布后安装：`npm install -g dsh-nsh@latest --include=optional`，运行 `dnsh` 或 `dsh-nsh`。需要 Node.js 18+。平台按 Node 的 `platform`/`arch` 选择，覆盖 Linux（glibc）、macOS、Windows 的 x64/arm64。无需安装 NSH 或 Rust，无安装脚本或额外下载。Windows 包随宿主附带对应架构的 Visual C++ 运行库，无需全局安装。其他系统动态库由操作系统提供。

仓库只保留一个私有 TUI 工作区：[package.json](package.json) 将 `dnsh` 和 `dsh-nsh` 指向同一入口 [bin/index.js](bin/index.js)。打包时，[packages.ts](../../.github/scripts/tui/packages.ts) 按同一张平台表在临时目录生成六个平台包的清单，并将它们以精确同版号写入公开主包的 `optionalDependencies`。打包后删除临时目录，源码无需平台占位包。

这种分发方式参考了 tsdown 所依赖的 Rolldown。用户只需安装主包，npm 会依据 `os`、`cpu` 和 Linux 的 `libc: ["glibc"]` 选择匹配的平台包，不支持 musl。

| 操作系统      | x64                   | arm64                   |
| ------------- | --------------------- | ----------------------- |
| Linux (glibc) | `@dsh-nsh/linux-x64`  | `@dsh-nsh/linux-arm64`  |
| macOS         | `@dsh-nsh/darwin-x64` | `@dsh-nsh/darwin-arm64` |
| Windows       | `@dsh-nsh/win32-x64`  | `@dsh-nsh/win32-arm64`  |

## 验证

- 在仓库根目录运行 `bun run --filter dsh-nsh test`（Node ≥24.2、npm 11、rustc，Windows 还需 MSVC 可再发行库）。用模拟 Rust 宿主执行 `npm pack`。从本地 tarball 离线安装主包，验证 npm 自动选择平台、排除 musl、`.bin`/`.cmd` 启动、参数与标准流、退出码、资源、权限、错版及缺包提示，不发布。
- 手动运行 **Release TUI to npm** 并填写 `X.Y.Z` 或 `X.Y.Z-alpha.N`：只构建和上传 7 个 Actions artifacts，不申请 OIDC、不发布。NSH 0.11.0 只从匹配入口的上级配置读取发布信息，故构建时临时将根 `nsh.json` 的 `entry` 指向 `client/tui/app.tsx`，保留 Rust 依赖和权限，执行 `nsh package client/tui/app.tsx --target tui` 后恢复。平台包包含 `dshnsh[.exe]` 和完整相邻 `nsh/`；外层源映射和归档不入包。

## 首次发布与重试

1. 确认拥有 `dsh-nsh` 和 `@dsh-nsh` scope 中的六个包名及公开发布权限。若 npm 需要先创建包，从可信默认分支手动构建一个独立的初始版本（如 `0.0.0`），核验并解压 Actions artifacts，用维护者交互登录及 2FA 对各 `.tgz` 执行 `npm publish ./<包>.tgz --access public --tag bootstrap --ignore-scripts`，先平台包后主包。不要在 CI 保存登录令牌。
2. 为 **每个** 包在 npm 设置 GitHub Actions Trusted Publisher：`hairyf` / `dsh-nsh`，工作流文件名 `release-tui.yml`，环境 `npm`。GitHub 中创建同名 environment，限制为 `v*` 和 `tui-v*` 标签并启用审批，设置标签规则限制创建、移动和删除。使用 GitHub 托管 runner、npm ≥11.5.1；OIDC 仅授予发布作业。公开和私有源仓库均使用 OIDC 可信发布。根据 GitHub push 事件，公开仓库启用 `--provenance`；[npm 不支持私有源仓库生成来源证明](https://docs.npmjs.com/trusted-publishers/)，因此私有仓库使用 `--provenance=false`。仓库身份或可见性校验失败时停止发布，不自动降级。
3. 在默认分支已包含的提交上新建标签。预发布用 `tui-vX.Y.Z-alpha.N`（例如 `tui-v0.1.0-alpha.1`），只更新 npm 的 `alpha`，不触发桌面发布；稳定版用 `vX.Y.Z`，更新 `latest`。验证 7 份清单后，先发平台包，最后发主包。此工作流不写 GitHub Release。若部分失败，选择 **Re-run failed jobs** 复用原始产物；已发布且 SHA-512 相同则跳过，内容冲突时停止并使用新版本，勿移动旧标签。

**仅限 `0.1.0-alpha.1` 首发修复**：不要移动、删除或重建原标签 `tui-v0.1.0-alpha.1`。它必须仍指向提交 `4d4eb192250c2de0d0e7aae31513ed1885a54be6`。修复合入默认分支后，只能在该提交的严格后代上新建不可变标签 `tui-v0.1.0-alpha.1-retry.1`。这次重试仍以 `0.1.0-alpha.1` 发布全部七个包，只使用 `alpha`，不更新 `latest`。已发布的同版包若完整性不符，立即停止；手动运行工作流仍只做试构建。
