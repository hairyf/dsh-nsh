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
IOS_USES_NON_EXEMPT_ENCRYPTION=false
```

## macOS

用 `xcrun notarytool store-credentials dsh-nsh` 在钥匙串保存公证凭据。如果使用 App Store Connect 团队 API 密钥，省略 `APPLE_NOTARY_PROFILE`，设置 `APPLE_API_KEY` 为 .p8 的绝对路径，并提供 `APPLE_API_KEY_ID` 和 `APPLE_API_ISSUER`。

运行 `bun run sign:macos`。版本默认取自 [nsh.json](../nsh.json)，标准版按本机架构构建。离线版需要先在独立工作区完成 [离线资源准备](../.github/actions/offline/action.yml)，保留对应的 `DSH_NSH_OFFLINE_DIR`，再运行 `FLAVOR=offline bun run sign:macos`。

应用会启用加固运行时、使用可信时间戳签名，交由 Apple 公证并装订票据。标准版更新包在 `dist/updates/`，包含同一份已公证应用。DMG 单独签名、公证、装订并挂载复验，通过后保存到 `dist/release/`。这两个目录沿用原文件名，同版本构建会覆盖同名文件。发布更新时仍需要原有的 NSH 更新签名流程。

## iOS

按 [nsh.json](../nsh.json) 中的 `id` 注册显式 App ID，选择与钥匙串证书匹配的 App Store Connect 分发描述文件。证书更新后需要重新生成描述文件并更新本机路径。

运行 `bun run sign:ios` 构建真机版，并在 `dist/signed/` 生成 `.appstore.ipa`。脚本会在签名前自动检查 `Assets.car` 中的 `AppIcon`，若存在透明通道则将 `assets/icon.png` 合成到纯黑不透明背景并用 `xcrun actool` 重新编译，避免 App Store Connect 报 `ITMS-90717`；如在环境或 `apple.env` 中设置了 `IOS_USES_NON_EXEMPT_ENCRYPTION=false`（或 `true`），会同步写入 `Info.plist` 的 `ITSAppUsesNonExemptEncryption` 字段以声明出口合规。随后核对团队、证书、包名、有效期、分发类型、不透明图标、合规字段与签名权限，并重新解包复验。这个文件用于 App Store Connect 和 TestFlight 分发，不能直接侧载。

`dist/release/` 中的 `.unsigned.ipa` 仍供自行签名。如果已有来自可信构建的同版本未签名 IPA，可将它放入这个目录后运行 `bun run sign:ios --skip-build`。需要指定版本时设置 `VERSION`，例如 `VERSION=0.1.0-alpha.3 bun run sign:ios --skip-build`。签名不会改变构建使用的 SDK 和版本号。
