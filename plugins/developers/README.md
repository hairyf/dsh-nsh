# 申请 DSH NSH 开发者认证

社区插件可以直接使用自己的根签发扩展。申请认证时向本仓库提交 PR，在 [verified.json](verified.json) 中按精确扩展 ID 添加一条记录，内容如下。

```json
{
  "org.example.dsh.greeting": {
    "package": "dsh-plugin-greeting",
    "releaseKey": "开发者 release.pub 的完整 Base64 公钥",
    "repository": "https://github.com/example/dsh-plugin-greeting"
  }
}
```

PR 中附 npm 维护者身份、源码仓库和公钥归属证明，例如由 npm 维护者发布包含同一公钥和扩展 ID 的版本，再链接该版本与对应源码提交。密钥轮换时附上原申请和新公钥的归属证明。私钥由各自持有人保管。

维护者核对 npm 权限、仓库归属、ID 唯一性和公钥。核验后用离线项目根执行以下命令，每份证书限定一个 ID。将公开证书和项目根公钥交给作者，在 PR 记录证书范围、有效期及核验结果。

```sh
nsh certify --root project-root.secret --key release.pub --apps org.example.dsh.greeting --days 365 -o release.cert
```

作者只需更换打包证书及 npm 元数据中的根公钥，再用自己的发布私钥打包。客户端中的认证记录随宿主版本发布。认证标代表 DSH NSH 核验过开发者身份及发布范围，具体版本代码审查结果另行记录。已持有社区授权的用户需先撤销旧绑定，再确认项目根。
