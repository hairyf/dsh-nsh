---
name: adapt
description: 用 /adapt 接入 NSH 插件，或用 update 增量同步上游。
disable-model-invocation: true
---

先读 [native-ui](../native-ui/SKILL.md) 和[插件适配指南](../../../docs/adapt.md)。

- `/adapt [plugin]` 对照上游源码和现有适配，接入入口、接口与交互。
- `/adapt [plugin] update` 对比已适配版本与目标版本，只同步功能、界面布局改动、修复和接口差异，保留已有原生适配。

实测入口和核心操作，报告适配版本与剩余差异。
