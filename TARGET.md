/poteto-mode 基于 NSH 混合模式

- 制作 client/app（Window / MacOS / Linux / Android）
- 制作 client/tui

其他相关：

- client/components/ 可能是统一需要使用的组件
- crates/ 可能是统一需要使用 / 额外单独封装的 rust 库
- server/ 统一后端

参考：

- references/deepseek-harness/*
- references/nsh-longbridge-ai/*
- references/shadcn/*
- references/dsh-go/*
- references/dsh-tui/*

原则：

- 使用 nsh 原生主题与色彩，仅改主题色（绿改为反色，暗色主题则白，亮色主题则黑），不改动样式
- dsh-nsh 全平台完成度 100% 实现拥有 dsh-go / dsh-tui 除娱乐性/宠物/自定义主题外的所有功能
- 统一后端，app / tui 统一使用一个 server/ 后端逻辑
- 零配置原则，默认使用 profile nsh 端口你自己随便想，自动检测 dsh 命令 / 运行时，没有则自动下载

其他：

- 品牌风格：高级、专业开发、简约、快速、黑白、高效
- README 风格：参考 dsh-go（不要动漫角色）、dsh-tui（不要动漫角色）、nuxt/nuxt、
  极简，一目了然，仅输出英文 / 中文即可
- README 图片：真实运行截图 + 生成背景 + 图片合成，简约美观

- Logo 设计：想不出来，你自己弄

- other... 灵感枯竭，你帮我想
