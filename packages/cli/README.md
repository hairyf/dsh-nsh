# @dsh-nsh/cli

用 Bun 和 NSH 0.11.1 创建、检查和签名 DSH NSH 客户端扩展。命令名为 `dsh-nsh-plugin`。在宿主仓库旁执行下列命令，`--local` 会安装同一源码树中的 CLI、SDK 和 UI。

```sh
bun ./dsh-nsh/packages/cli/index.js create dsh-plugin-greeting --id org.example.dsh.greeting --local ./dsh-nsh
cd dsh-plugin-greeting
bun install
bun run build
nsh check client
bun run verify
bun pm pack --dry-run
```

| 命令                                                     | 行为                                                                                           |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `create <dir> --id <id> [--name <npm>] [--local <repo>]` | 创建 Cordis 入口、补丁、客户端和配置。省略 --local 时使用同版本 npm 包。                       |
| `init-keys`                                              | 在 `~/.nsh/publishers/<id>` 初始化社区根、发布密钥和证书。用 --keys 或 DSH_NSH_KEYS 覆盖目录。 |
| `build`                                                  | 初次构建自动初始化密钥，签发并验证 `client/index.nshpkg`，记录根公钥。                         |
| `dev`                                                    | 监听 client 内的源文件并重新构建。                                                             |
| `verify`                                                 | 验签，检查扩展身份、版本、宿主/API 和 8 MiB 上限。                                             |
| `request --repository <https-url> --proof <https-url>`   | 生成开发者认证 PR 需要的两个公开文件。                                                         |

使用项目认证时用 `--cert` 指定证书，`--root` 指定项目公钥，或设置 `DSH_NSH_CERT` 和 `DSH_NSH_ROOT` 供构建和 prepack 使用。发布新版本前递增 client/nsh.json 的 build。密钥目录放在项目外。

[开发指南](https://github.com/hairyf/dsh-nsh/blob/main/docs/extensions.md) · [认证与撤销](https://github.com/hairyf/dsh-nsh/tree/main/plugins/developers)
