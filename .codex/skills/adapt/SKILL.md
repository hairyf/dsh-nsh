---
name: adapt
description: 将新插件适配到 NSH，或增量同步已适配插件的上游更新。
disable-model-invocation: true
---

新增适配和 `update` 都先阅读并执行 [native-ui](../native-ui/SKILL.md)。只保留业务上游的布局排版与完整交互，清除自定义外观，全部控件与样式复用项目原生组件或 NSH 官方案例。

- `/adapt [plugin]`：阅读插件上游源码，参照 `plugins/adapt/` 中已有实现，接入插件入口、数据接口和交互，使用 NSH 原生组件。
- `/adapt [plugin] update`：确认已适配版本与目标版本，对比上游差异，增量同步功能、修复和接口变更，保留已有原生适配。

- 验证插件入口和核心操作，说明适配版本与尚未覆盖的差异。
- meta.ts / meta.md / app/* / tui/*
