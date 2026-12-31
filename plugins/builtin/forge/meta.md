# 变更请求与工作树

适配 [@deepseek-ai/dsh-experimental-forge-bundle 0.4.0-rc.1](https://github.com/deepseek-ai/deepseek-harness/tree/a27af8b2726eccfcbdbffc1c79b5100248bb81bc/packages/experimental/forge-bundle)。包由 DSH 提供，默认关闭。启用后，在「插件 → DSH NSH 适配 → 变更请求与工作树」按宿主声明的顺序管理组件。名称、描述和运行状态来自当前设备。

- 在 GitHub 和 GitLab 的组件设置中管理主机，使用该设备的 `gh` 和 `glab` 登录。
- 在「代码评审」查看变更请求、检查、提交、差异和对话。评审面板依赖 `forge`、`forge-session` 和 `forge-panel`。各平台组件单独控制来源。
- 在新会话中选择 Git 工作树，在组件设置中管理归档后的保留策略。工作树入口依赖 `worktree` 和 `worktree-ui`。工具组件由宿主管理。

适配端通过 DSH 的插件、设置和评审接口读写当前设备，使用 NSH 原生组件。上游代码使用 [MIT 许可](LICENSE)。
