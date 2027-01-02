---
name: refork
description: 用 /refork [目标] 从上游重新移植页面、组件或功能。
disable-model-invocation: true
---

先读 [native-ui](../native-ui/SKILL.md)，用 [graph](../graph/SKILL.md) 调查上下游入口与依赖，建立变更矩阵。以目标上游为准，按矩阵逐项移植并验收布局与完整交互。仅移除已被替代且无调用的旧实现。
