# 构建与发布

## 持续集成

[CI](workflows/ci.yml) 在三个独立的 Ubuntu runner 上并行运行，避免 Rust 工作区、App 和 TUI 测试宿主的编译产物占满同一块磁盘。`validate` 负责格式、静态检查、Rust 和 Bun 测试；`app` 运行 App 和插件的无界面测试；`tui` 运行终端测试并构建两端字节码。分支保护仍使用 `verify`，只有三个任务均成功才通过。

## App 版本与发布顺序

发布新版本前，请在默认分支历史中选择已审核且包含对应[版本说明](#版本说明)的提交。已有标签 `app-v0.1.0-alpha.1` 是唯一允许的 App 预发布标签，仅用于桌面和移动 App。该版本在 GitHub 标记为 **Pre-release**，可见范围受仓库访问权限限制，不设为 **Latest**，也不触发 [TUI 的 npm 发布](workflows/release-tui.yml)。

稳定版仍用 `vX.Y.Z`，原有稳定发布流程不变（该标签也触发 TUI 稳定版）。用仓库规则保护发布标签的创建、更新和删除。工作流核对标签与提交，不要通过移动或重建标签重试。

[主工作流](workflows/release.yml) 先发布 **10 个普通版 + 4 个 Offline 桌面包**，再由[移动端工作流](workflows/release-mobile.yml)将可发布的 APK、IPA 追加到同一 Release。发布附件名始终使用完整版本号，不带标签前缀：本次为 `DSH.NSH_0.1.0-alpha.1.` 加下表后缀；稳定版为 `DSH.NSH_X.Y.Z.` 加后缀。安装包内部的版本字段另按平台处理：

| 平台          | 首个 App 预发布的内部版本                                                                        |
| ------------- | ------------------------------------------------------------------------------------------------ |
| Linux         | Debian 包版本 `0.1.0~alpha.1`，排序低于 `0.1.0`；对外的 `.deb` 文件名仍用 `0.1.0-alpha.1`。      |
| Windows       | [MSI 与 Bundle](scripts/package-windows/version.ts) 的安装版本均为 `0.0.1`，以便升级到 `0.1.0`。 |
| macOS / iOS   | 应用的 `CFBundleShortVersionString` 为 `0.1.0`。                                                 |
| Android / iOS | `versionCode` / `CFBundleVersion` 均为 `1`。                                                     |

稳定版移动构建号仍为 `major * 1000000 + minor * 1000 + patch + 1`。`minor`、`patch` 均不得超过 `999`，构建号不得超过 `2100000000`。

## 桌面端

在 Actions 手动运行 [Test desktop builds](workflows/build-test.yml) 可选择平台及 `standard`、`offline` 或 `all`。试构建使用不带标签前缀的版本号，留空取 `nsh.json`，只生成本次运行的 artifacts，不发布。

正式构建并行生成普通版和 [Offline](workflows/release-offline.yml) 包。每个 artifact 按 `<standard|offline>-<linux|macos|windows>-<x64|arm64>` 命名，安装包直接放在其根目录。工作流校验本次运行的目录、文件名、数量和大小，全部通过后上传至同一草稿，复核后发布。

| 平台    | 普通版后缀（10 件）                                            | Offline 后缀（4 件）                     |
| ------- | -------------------------------------------------------------- | ---------------------------------------- |
| Linux   | `amd64.AppImage`、`amd64.deb`、`aarch64.AppImage`、`arm64.deb` | x64：`Offline.deb`                       |
| macOS   | `aarch64.dmg`、`x64.dmg`                                       | `Offline.aarch64.dmg`、`Offline.x64.dmg` |
| Windows | `x64.exe`、`x64.msi`、`arm64.exe`、`arm64.msi`                 | x64：`Offline.exe`                       |

## 移动端

[Android 构建](workflows/build-android.yml) 和 [iOS 构建](workflows/build-ios.yml) 只生成 artifacts，不直接写入 Release。手动运行 [Android 试构建](workflows/build-test-android.yml) 或 [iOS 试构建](workflows/build-test-ios.yml) 不使用正式签名，也不发布。

桌面 14 件发布后，两个移动平台可独立成功。若其中一个平台构建失败，工作流仍会上传另一方通过校验的附件，随后报告失败。Android 正式签名未配置或校验失败时，**不得上传测试签名的 `.test.apk`**，但仍可发布通过校验的未签名 IPA。请同时核对 Actions 结果和 Release 实际附件。

| 平台    | 本次 Release 附件                    | 用途                                                                                                        |
| ------- | ------------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| Android | `DSH.NSH_0.1.0-alpha.1.apk`          | 正式签名的通用 APK，包含 `arm64-v8a` 和 `x86_64`。                                                          |
| iOS     | `DSH.NSH_0.1.0-alpha.1.unsigned.ipa` | iPhoneOS arm64 真机包，非模拟器包。CI 不使用 Apple 密钥；安装前须自行签名。连接电脑使用，不含本地 Harness。 |

### Android 发布签名

在 GitHub 的 `android-release` 环境配置以下值。部署规则仅允许受保护的发布标签，除稳定标签 `vX.Y.Z` 外，须**单独允许 `app-v0.1.0-alpha.1`**。不要向分支、试构建或 TUI 标签开放正式密钥。签名前重新核对标签、默认分支历史及待签名 APK。

- **Secrets**：`ANDROID_KEYSTORE_BASE64`（密钥库的 Base64 编码）、`ANDROID_KEYSTORE_PASSWORD`（密钥库密码）、`ANDROID_KEY_ALIAS`（密钥别名），以及可选的 `ANDROID_KEY_PASSWORD`（密钥密码，缺省使用密钥库密码）。
- **Variable**：`ANDROID_CERT_SHA256`（正式签名证书的 SHA-256 指纹，64 位十六进制，可带冒号）。妥善备份密钥库和密码，后续更新须使用同一签名密钥。

## 版本说明

复制[首个预发布示例](release-notes/0.1.0-alpha.1.json)为 `.github/release-notes/<version>.json`。文件名和 `version` 字段使用同一版本号，不带 `v` 或 `app-v` 前缀。保留 `features`、`fixes`、`performance` 三个数组，允许个别为空，合计至少一条。每条填写小写 `scope` 和中英文纯文本 `zh`、`en`，不要手写 Markdown、HTML 或下载链接。

在仓库根目录预览并验收（将示例版本替换为目标版本）：

```sh
node .github/scripts/release/notes.ts 0.1.0-alpha.1
node --test '.github/scripts/release/*.test.ts'
```

预览默认使用本仓库和私有可见性。用 `GITHUB_REPOSITORY=owner/repo` 指定链接目标，用 `RELEASE_VISIBILITY=public` 预览公开仓库的下载量；私有仓库只显示包数。脚本生成标题 `v<version>`、三级标题「新功能 / Features」「问题修复 / Bug Fixes」「性能优化 / Performance」及 `**scope** 中文<br>English` 条目。下载表和链接自动生成，移动端以 **Assets** 实际附件为准；末尾的 **ChangeLog** 指向截至该标签的提交记录。

主工作流在 `prepare` 和 `publish` 阶段校验说明，发布前回读草稿核对标题与正文。校验失败时不要绕过工作流直接在网页发布。重跑旧标签仍使用原提交，不会取得后续规则；不要移动或重建标签。补发附件不改正文。

## 重跑与补发

构建失败或草稿上传中断时，在 Actions 重跑原工作流。自动重跑不会覆盖已发布的桌面安装包，只会补齐缺失的移动附件。若需手工补发，请直接在已发布的标签上运行对应工作流，不要使用分支或另传版本号。以下命令用于本次预发布，稳定版将 `--ref` 换成实际 `vX.Y.Z` 标签。

- 已发布 10 个普通包后，运行 `gh workflow run release-offline.yml --ref app-v0.1.0-alpha.1`，仅补发或替换 4 个 Offline 包。
- 已发布全部 14 个桌面包后，若只缺 APK，补齐 Android 正式签名配置，再运行 `gh workflow run release-mobile.yml --ref app-v0.1.0-alpha.1 -f platform=android`。只补发 IPA 时改用 `-f platform=ios`。不指定平台时默认为 `both`。手动补发会替换所选平台的同名附件，不改其他平台的包。

在仓库根目录运行 `node --test '.github/scripts/**/*.test.ts'` 可检查全部 CI 脚本测试。

## TUI（npm）

[TUI](../packages/tui/README.md) 以 `dsh-nsh` 单独发布到 npm，不作为 GitHub Release 的附件。命令入口是 [bin/index.js](../packages/tui/bin/index.js)，打包与发布脚本位于 [scripts/tui](scripts/tui/)。打包时按平台表临时生成六个 `@dsh-nsh/<平台>-<架构>` 包，无需在仓库中保留占位工作区。先发布六个平台包，再发布同版主包。七个包都需分别配置 npm 可信发布。用户只安装 `dsh-nsh`，npm 则通过可选依赖选择当前平台（Linux 仅 glibc）。

在仓库根目录运行 `bun install --frozen-lockfile`，再运行 `bun run --filter dsh-nsh test`，只验证 TUI 的 npm 包，不运行私有根包 `dsh-nsh-monorepo` 的测试，也不会发布。
