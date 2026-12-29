---
name: skill-creator
description: 创建、改进和验证可复用的 DSH 技能。Create, refine, and test DSH skills from a workflow or example.
---

# 创建技能 · Create a skill

按用户使用的语言编写技能。先从对话提取目标、触发场景、输入示例和验收标准，只追问影响交付的缺失信息。

Write in the user's language. Infer the goal, trigger, sample input, and acceptance criteria from the conversation. Ask only for missing details that affect the result.

1. 编辑已有技能时先读原文，保留用户的自定义内容。新建项目技能写入 `.dsh/skills/<name>/SKILL.md`，个人技能写入 DSH 主目录的 `skills/<name>/SKILL.md`，默认主目录为 `~/.dsh`。按用户指定的范围保存。
2. 用小写英文字母、数字和连字符命名。以 `---` 包围 YAML 文件头，填写与目录名一致的 `name` 和说明何时使用、完成什么任务的 `description`。在正文中写清关键步骤、约束和输出格式。
3. 用一个真实示例验证输出，再检查相似但无关的请求是否会误触发。报告路径、调用示例和实际验证结果。无法写入时提供完整文件内容与目标路径。

1. Read an existing skill before editing it and preserve local customizations. For a new skill, follow the requested scope. Use `.dsh/skills/<name>/SKILL.md` in the project or `skills/<name>/SKILL.md` under the user's DSH home (default `~/.dsh`).
2. Use lowercase letters, digits, and hyphens. Between YAML `---` delimiters, set `name` to the directory name and describe the task and trigger in `description`. Specify the essential steps, constraints, and output format in the body.
3. Check the output against a real example and check for false matches on a similar request. Report the path, an example invocation, and observed results. If the destination is unwritable, return the complete file and its intended path.
