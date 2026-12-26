---
name: refork
description: 用 /refork [目标] 基于上游实现重新移植指定页面、组件或功能。
disable-model-invocation: true
---

先查阅 `references/nsh-longbridge-ai` 和 `references/nsh/examples`，以两者为实现、布局和交互基准，优先复用现成组件与样式。
禁止为业务需求修改上游通用组件。差异通过参数、组合或业务层封装解决。
验证关键交互与视觉表现，仅清理已被替代且不再使用的旧实现。
