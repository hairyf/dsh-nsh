---
name: refork
description: 用 /refork [目标] 基于上游实现重新移植指定页面、组件或功能。
disable-model-invocation: true
---

先阅读并执行 [native-ui](../native-ui/SKILL.md)。一比一保留业务上游的布局排版和完整交互，清除自定义外观，全部控件与样式复用项目原生组件或 NSH 官方案例。
验证关键交互与视觉表现，仅清理已被替代且不再使用的旧实现。
