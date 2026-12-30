# DSH NSH 开发者认证

用户可直接信任社区发布者。申请认证后，用户安装时能看到「✓ DSH NSH 认证开发者」。这个标记代表维护者核验过开发者、npm 包、扩展 ID 和发布公钥。每一版代码的审查结论需另行记录。每台接收设备仍由用户确认。

同一个开发者可维护多个插件。每个扩展 ID 独立申请，每份证书只允许一个 ID。仓库保存公开材料，签发使用独立的项目扩展根，应用更新使用另一套密钥。

```text
plugins/developers/
  org.example.dsh.greeting/
    developer.json    作者提交的 npm 名、ID、仓库与归属证明
    release.pub       作者提交的 Base64 发布公钥
    release.cert      审核后由维护者签发的公开证书
  verified.json       脚本生成的有效登记
  revoked.json        已撤销发布公钥的 Base64 字符串数组
```

## 作者提交申请

按[开发指南](../../docs/extensions.md)构建签名包。在自己控制的 npm 版本和对应源码提交里公开扩展 ID 和 `release.pub` 内容，例如在 README 的发布者一节注明两者。让审核人能从 npm 版本找到源码提交和同一把公钥。

在插件目录运行，替换两个公开 HTTPS 链接。默认取 `~/.nsh/publishers/<id>/release.pub`。自定义密钥目录时传 `--keys`。

```sh
bun run dsh-nsh-plugin request --repository https://github.com/example/dsh-plugin-greeting --proof https://www.npmjs.com/package/dsh-plugin-greeting/v/1.0.0
```

把生成的 `developers/org.example.dsh.greeting/` 复制到本仓库 `plugins/developers/` 下。申请 PR 仅包含 `developer.json` 和 `release.pub`，附 npm 维护者账号、版本链接、对应源码提交、扩展功能与所需权限。私钥始终留在持有者处。CI 会检查目录和公钥格式、包名唯一性、证书和名单一致性。此时脚本输出 `Awaiting maintainer review`，登记仍处于待审核状态。

## 维护者审核与签发

1. 确认 PR 仅新增上述公开文件。独立检查 npm 的维护者、版本归属、源码仓库权限和公钥一致性，核对 ID 所属域、包名以及历史撤销记录。在 PR 记录核验结果、源码提交与审批人。
2. 合并审核通过的申请。在离线签发机上使用已审查的干净仓库和 NSH 0.11.1。核对 `nsh.json` 的 `extensions.roots[0]` 是项目扩展根公钥。签发机执行受信任的维护脚本，根私钥位于仓库外的离线介质上。CI 只验证公开材料。
3. 从仓库根目录执行以下命令。`issue` 为该 ID 签发 365 天证书，先校验项目签名和范围再写入，自动生成 `verified.json`。

```sh
bun scripts/developers.ts check
bun scripts/developers.ts issue org.example.dsh.greeting /offline/project-root.secret
bun scripts/developers.ts check
git diff -- plugins/developers/verified.json
git status --short plugins/developers
```

4. 维护者发起签发 PR，提交新 `release.cert` 和生成的名单。由另一名维护者复核公钥、包名、证书 ID 和有效期，注明原申请链接。合并后通过正常宿主版本分发名单。向作者提供证书链接及包含该登记的最低宿主版本。

## 作者使用认证证书

保留原来的 `release.secret`，下载自己目录下的 `release.cert`。把对应宿主版本 [nsh.json](../../nsh.json) 的 `extensions.roots[0]` 单独存成文本文件 `project.pub`。在构建和打包环境中指定这两个文件。下面以 PowerShell 为例。

```powershell
$env:DSH_NSH_CERT = 'D:/keys/greeting/project.cert'
$env:DSH_NSH_ROOT = 'D:/keys/greeting/project.pub'
bun run build
bun run verify
bun pm pack --dry-run
```

更新前递增 `client/nsh.json` 的 build。CLI 自动写入 `dshNsh.root`。已信任社区根的用户需要撤销旧绑定、重启并确认新根。之后作者可在证书有效期内自行签名发版。

## 续签、换钥与撤销

- **续签** 在到期前复核归属，维护者在离线工作副本移出旧 `release.cert`，按原 ID 重新执行 `issue`，提交新证书并请作者重打包。证书有效期由 NSH 运行时验签执行。
- **撤销** 将泄露或停用的完整发布公钥追加到 [revoked.json](revoked.json)，在仓库根目录运行下面两条命令，提交撤销表及重建的 [verified.json](verified.json)。该密钥关联的所有扩展都会受影响，包括社区签名。撤销随宿主更新生效，紧急时用户可立即在本机卸载并撤销信任。
- **换钥** 先撤销旧发布公钥。按原 ID 更新申请和归属证明，移出旧证书，重新审核与签发。发布新版本时使用对应新私钥和新证书。根公钥发生变化的设备需重新授权。

```sh
bun scripts/developers.ts sync
bun scripts/developers.ts check
```

故障复现可在宿主运行 `bun run test:extensions`。该测试在临时目录生成测试根，覆盖申请、错误签发根、签名包、登记、撤销和篡改。
