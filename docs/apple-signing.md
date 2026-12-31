# macOS 和 iOS 签名

签名只在显式运行以下命令时启用。普通 CI 保留原来的临时签名 DMG 和未签名 IPA。两个命令都不会创建 GitHub Release、上传到 TestFlight 或提交审核。

## 准备

在 Mac 上安装完整 Xcode，使用与 [构建环境](../.github/actions/setup/action.yml) 和 [NSH 安装脚本](../.github/scripts/setup/install-nsh.ts) 匹配的 Node、Bun、Rust 和 NSH。在仓库根目录运行 `bun install --frozen-lockfile` 和 `nsh check .`。iOS 需要 Apple 芯片的 Mac、iPhoneOS SDK 以及 `rustup target add aarch64-apple-ios`。

用 `security find-identity -v -p codesigning` 检查钥匙串里的有效身份。macOS 站外分发使用 Developer ID Application，iOS 使用 Apple Distribution。如果同一团队有多个同类身份，在当前命令前设置 `APPLE_SIGNING_SHA1` 选择证书指纹。

签名命令可从用户目录的 `~/.config/dsh-nsh/apple.env` 加载配置，也可以直接使用环境变量。环境变量优先。只需配置目标平台用到的字段。将配置权限设为 `600`，私钥及描述文件保存在仓库外。

```dotenv
APPLE_TEAM_ID=YOURTEAMID
APPLE_NOTARY_PROFILE=dsh-nsh
IOS_PROVISIONING_PROFILE="/path/to/DSH_NSH_App_Store.mobileprovision"
IOS_ACTIVITIES_PROVISIONING_PROFILE="/path/to/DSH_NSH_Activities_App_Store.mobileprovision"
IOS_USES_NON_EXEMPT_ENCRYPTION=false
```

## macOS

用 `xcrun notarytool store-credentials dsh-nsh` 在钥匙串保存公证凭据。如果使用 App Store Connect 团队 API 密钥，省略 `APPLE_NOTARY_PROFILE`，设置 `APPLE_API_KEY` 为 .p8 的绝对路径，并提供 `APPLE_API_KEY_ID` 和 `APPLE_API_ISSUER`。

运行 `bun run sign:macos`。版本默认取自 [nsh.json](../nsh.json)，标准版按本机架构构建。离线版需要先在独立工作区完成 [离线资源准备](../.github/actions/offline/action.yml)，保留对应的 `DSH_NSH_OFFLINE_DIR`，再运行 `FLAVOR=offline bun run sign:macos`。

应用会启用加固运行时、使用可信时间戳签名，交由 Apple 公证并装订票据。标准版更新包在 `dist/updates/`，包含同一份已公证应用。DMG 单独签名、公证、装订并挂载复验，通过后保存到 `dist/release/`。这两个目录沿用原文件名，同版本构建会覆盖同名文件。发布更新时仍需要原有的 NSH 更新签名流程。

## iOS

按 [nsh.json](../nsh.json) 中的 `id` 注册显式 App ID，选择与钥匙串证书匹配的 App Store Connect 分发描述文件。证书更新后需要重新生成描述文件并更新本机路径。

运行 `bun run sign:ios` 构建真机版，并在 `dist/signed/` 生成 `.appstore.ipa`。脚本会在签名前自动检查 `Assets.car` 中的 `AppIcon`，若存在透明通道则将 `assets/icon.png` 合成到纯黑不透明背景并用 `xcrun actool` 重新编译，避免 App Store Connect 报 `ITMS-90717`；如在环境或 `apple.env` 中设置了 `IOS_USES_NON_EXEMPT_ENCRYPTION=false`（或 `true`），会同步写入 `Info.plist` 的 `ITSAppUsesNonExemptEncryption` 字段以声明出口合规。随后核对团队、证书、包名、有效期、分发类型、不透明图标、合规字段与签名权限，并重新解包复验。这个文件用于 App Store Connect 和 TestFlight 分发，不能直接侧载。

`dist/release/` 中的 `.unsigned.ipa` 仍供自行签名。如果已有来自可信构建的同版本未签名 IPA，可将它放入这个目录后运行 `bun run sign:ios --skip-build`。需要指定版本时设置 `VERSION`，例如 `VERSION=0.1.0-alpha.3 bun run sign:ios --skip-build`。签名不会改变构建使用的 SDK 和版本号。主应用包含 Live Activities 扩展 `PlugIns/DSHActivities.appex`（`dev.dshnsh.app.activities`），签名前需同时提供主应用与扩展两份 App Store 描述文件。

## GitHub Actions 自动签名、TestFlight 上传与外部 Beta 审核

正式发布工作流（[release.yml](../.github/workflows/release.yml)、[release-offline.yml](../.github/workflows/release-offline.yml)、[release-mobile.yml](../.github/workflows/release-mobile.yml)）在构建阶段不加载任何 Apple 签名凭据，仅在开启对应仓库级 Variables 时调用独立签名与发布工作流（[sign-macos.yml](../.github/workflows/sign-macos.yml)、[release-testflight.yml](../.github/workflows/release-testflight.yml)），并在结束时通过 `if: always()` 清理临时钥匙串与私钥。普通 PR 与 `Packages` 试构不接触任何 Apple Secrets。

需要配置的仓库级 Secrets：

- `APPLE_TEAM_ID`：10 位苹果开发者团队 ID
- `APPLE_CERTIFICATE` / `APPLE_CERTIFICATE_PASSWORD`：macOS `Developer ID Application` 证书 `.p12` 的 Base64 及密码
- `IOS_DISTRIBUTION_CERTIFICATE` / `IOS_DISTRIBUTION_CERTIFICATE_PASSWORD`：iOS `Apple Distribution` 证书 `.p12` 的 Base64 及密码
- `IOS_PROVISIONING_PROFILE`：`dev.dshnsh.app` 的 App Store `.mobileprovision` Base64
- `IOS_ACTIVITIES_PROVISIONING_PROFILE`：`dev.dshnsh.app.activities` 的 App Store `.mobileprovision` Base64
- `APP_STORE_CONNECT_API_KEY` / `APP_STORE_CONNECT_KEY_ID` / `APP_STORE_CONNECT_ISSUER_ID`：App Store Connect 团队 API Key 的原始 `.p8` 文本、Key ID 与 Issuer ID（同时用于 macOS 公证、TestFlight 上传与外部 Beta 自动送审；外部 Beta 送审需 App Manager 或以上角色）

需要配置的仓库级 Variables：

- `APPLE_SIGNING_ENABLED`：`true` 时自动对正式版和离线版 macOS DMG 及更新包签名并公证
- `IOS_TESTFLIGHT_ENABLED`：`true` 时自动签名 iOS IPA 并上传至 App Store Connect（保留原有未签名 IPA 供 GitHub Release 下载）
- `IOS_BETA_REVIEW_ENABLED`：`true` 时等待本次精确版本与构建号处理为 `VALID`，写入测试说明、开启自动通知、提交外部 Beta 审核并关联 `TESTFLIGHT_BETA_GROUP_ID`
- `TESTFLIGHT_BETA_GROUP_ID`：目标外部 TestFlight 测试组 ID

在合入 `main` 后、开启自动开关之前，可先手动试跑 [release-testflight.yml](../.github/workflows/release-testflight.yml)（支持 `skip_upload=true` 仅验签校验，或传入 `build_override` 避免与已有构建号冲突）：

```bash
gh workflow run release-testflight.yml --repo hairyf/dsh-nsh --ref main -f skip_upload=true
```
