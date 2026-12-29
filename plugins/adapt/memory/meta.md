# 记忆与学习

- 记忆管理与会话服务使用 NSH 原生控件和 DSH 会话接口实现，参考 [LobeHub canary 54e7d96](https://github.com/lobehub/lobehub/tree/54e7d96c82737b33f41f941bb0633f22acd03b6b/src/routes/%28main%29/memory) 与 [用户记忆引擎](https://github.com/lobehub/lobehub/tree/54e7d96c82737b33f41f941bb0633f22acd03b6b/packages/memory-user-memory)。
- 词云改编自 [LobeHub f2310f2d 的 RoleTagCloud](https://github.com/lobehub/lobehub/tree/f2310f2d77a4a928f64f67c3772943daa63bbdeb/src/routes/%28main%29/memory/%28home%29/features/RoleTagCloud)，适用 [LobeHub Community License](app/role-cloud/LICENSE)。NSH WebView 使用离线字体和邻近节点间的柔性曲线。在 app/role-cloud 运行 `bun install --frozen-lockfile --ignore-scripts` 后用 `bun run build` 重新生成内嵌脚本。
- DS Bot e818174f1 的宿主接口见 bot/server/memory.mjs。全局和工作区数据按 DSH profile 存放，机器人和群聊正文以原生 memory-view 为准。
- 内置宿主扩展 nsh-memory 随普通 profile 启动。App 通过侧栏和运行设置访问，TUI 使用 /memory。
