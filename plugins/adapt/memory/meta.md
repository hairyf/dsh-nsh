# 记忆与学习

- 功能参考 [LobeHub canary 54e7d96](https://github.com/lobehub/lobehub/tree/54e7d96c82737b33f41f941bb0633f22acd03b6b/src/routes/%28main%29/memory) 与 [用户记忆引擎](https://github.com/lobehub/lobehub/tree/54e7d96c82737b33f41f941bb0633f22acd03b6b/packages/memory-user-memory)，LobeHub Community License。使用 NSH 原生控件和 DSH 会话服务独立实现。
- DS Bot e818174f1 的宿主接口见 bot/server/memory.mjs。个人和工作区数据按 DSH profile 存放，机器人和群聊正文以原生 memory-view 为准。
- 内置宿主扩展 nsh-memory 随普通 profile 启动。App 通过侧栏和运行设置访问，TUI 使用 /memory。
