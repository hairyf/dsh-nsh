# DSH NSH TUI · npm

预发布安装：`npm install -g dsh-nsh@alpha --include=optional`（可将 `alpha` 换成 `0.1.0-alpha.1`）。稳定版发布后安装：`npm install -g dsh-nsh@latest --include=optional`，运行 `dsh-nsh`。需要 Node.js 18+。平台按 Node 的 `platform`/`arch` 选择，覆盖 Linux（glibc）、macOS、Windows 的 x64/arm64。无需安装 NSH 或 Rust，无安装脚本或额外下载。Windows 包随宿主附带对应架构的 Visual C++ 运行库，无需全局安装。其他系统动态库由操作系统提供。

[package.json](package.json) 声明 `dsh-nsh` 工作区和 [bin/index.js](bin/index.js) 命令。仓库根包与工作区均保持 private；[CI 脚本](../../.github/scripts/tui/) 只发布独立生成的公开 tarball，主包精确依赖六个同版 `-<platform>-<arch>` 可选包。

## 验证

- 在仓库根目录运行 `bun run --filter dsh-nsh test`（Node ≥24.2、npm 11、rustc，Windows 还需 MSVC 可再发行库）。用模拟 Rust 宿主真实执行 `npm pack`、离线安装与 `.bin`/`.cmd` 启动，检查参数、标准流、退出码、资源、权限及缺包提示，不发布。
- 手动运行 **Release TUI to npm** 并填写 `X.Y.Z` 或 `X.Y.Z-alpha.N`：只构建和上传 7 个 Actions artifacts，不申请 OIDC、不发布。NSH 0.11.0 只从匹配入口的上级配置读取发布信息，故构建时临时将根 `nsh.json` 的 `entry` 指向 `client/tui/app.tsx`，保留 Rust 依赖和权限，执行 `nsh package client/tui/app.tsx --target tui` 后恢复。平台包包含 `dshnsh[.exe]` 和完整相邻 `nsh/`；外层源映射和归档不入包。

## 首次发布与重试

1. 确认拥有全部 7 个名称。若 npm 需要先创建包，从可信默认分支手动构建一个独立的初始版本（如 `0.0.0`），核验并解压 Actions artifacts，用维护者交互登录及 2FA 对各 `.tgz` 执行 `npm publish ./<包>.tgz --access public --tag bootstrap --ignore-scripts`，先平台包后主包。不要在 CI 保存登录令牌。
2. 为 **每个** 包在 npm 设置 GitHub Actions Trusted Publisher：`hairyf` / `dsh-nsh`，工作流文件名 `release-tui.yml`，环境 `npm`。GitHub 中创建同名 environment，限制为 `v*` 和 `tui-v*` 标签并启用审批，设置标签规则限制创建、移动和删除。使用 GitHub 托管 runner、npm ≥11.5.1；OIDC 仅授予发布作业。
3. 在默认分支已包含的提交上新建标签。预发布用 `tui-vX.Y.Z-alpha.N`（例如 `tui-v0.1.0-alpha.1`），只更新 npm 的 `alpha`，不触发桌面发布；稳定版用 `vX.Y.Z`，更新 `latest`。验证 7 份清单后，先发平台包，最后发主包。此工作流不写 GitHub Release。若部分失败，选择 **Re-run failed jobs** 复用原始产物；已发布且 SHA-512 相同则跳过，内容冲突时停止并使用新版本，勿移动旧标签。
