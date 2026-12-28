---
name: native-ui
description: 新增或修改 NSH 界面时使用，含 /adapt、/adapt update 和 /refork。
---

## 实现

- 对照业务上游源码和截图，保留布局与完整交互。查阅 `references/nsh-longbridge-ai` 和 `references/nsh/examples` 的同类实现。
- 优先复用 `client/components/gallery-ui/`、`client/components/native/`、`client/app/ui/`、`client/tui/ui/`。缺少控件时按官方案例组合 `nsh/base` 并复用案例样式。
- 业务层只写布局，空间不足才换行。尺寸、主次和交互状态用公开参数或语义变体。清除范围内的自定义外观和样式覆盖。禁止自绘、用容器仿制控件或为单个页面修改通用组件。
- **清理样式时必须保留区分业务状态的颜色。** 沿用上游的状态判定规则，使用符合项目[色彩表](../../../theme.json)的颜色或 Tailwind 颜色变量，通过组件的 `tone`、`tint` 等公开参数传入。禁止硬编码色值或把不同状态统一成默认前景色。

## 验收

在相同视口实操上游和适配端，逐项核对入口与后续弹窗的层级、尺寸、对齐、间距、换行、文案、按钮顺序和主次，走通取消、关闭与重入。

对照 NSH 案例检查控件外观和交互反馈。切换深浅主题和业务状态，确认列表、详情和提示中的状态色一致、可辨。检查窄窗、触控和相关 TUI 键盘操作，报告实测范围、差异和未验证项。
