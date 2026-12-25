const tips = [
  ["Ctrl+O expands thinking text and tool details", "Ctrl+O 展开/收起思考全文与工具详情"],
  ["Ctrl+R searches input history; press again for next match", "Ctrl+R 搜索输入历史，重复按跳下一匹配"],
  ["Ctrl+T opens the session trajectory scene (same as /trace)", "Ctrl+T 打开会话轨迹场景（同 /trace）"],
  ["In trajectory: [ / ] jump failures, { / } jump turns", "轨迹里 [ / ] 跳上/下一个失败点，{ / } 跳轮次"],
  ["In trajectory, / queries fields like tool:, err:, >10s, tok>1k", "轨迹按 / 查询：tool: kind: err: >10s tok>1k 等字段"],
  ["Ctrl+B toggles panel focus; Alt+Z zooms the panel", "Ctrl+B 切换侧栏焦点，Alt+Z 放大/还原侧栏"],
  ["/vim enables vim editing: Esc to normal, i/a/o back to insert", "/vim 开启输入框 vim 编辑：Esc 切 normal，i/a/o 回 insert"],
  ["Ctrl+Enter interrupts the turn and sends immediately", "Ctrl+Enter 打断当前回合并立即发送"],
  ["Shift+Enter inserts a newline", "Shift+Enter 换行"],
  ["Alt+R resumes the latest session", "Alt+R 继续最近会话"],
];
export const TUI_TIPS = tips.map(([en]) => en);
const chineseTips = tips.map(([, zh]) => zh);
export const tuiTips = (lang: string) => lang.startsWith("zh") ? chineseTips : TUI_TIPS;

// /setup currently exposes language and appearance, not API key/model setup.
export const LAUNCHPAD_FIRST_RUN = [
  "New to dsh-nsh? Type /setup to choose your language and appearance.",
  "第一次用 dsh-nsh？输入 /setup 设置语言和外观。",
] as const;

// The launchpad rotates its own three hints, not the chat /tips catalogue.
export const LAUNCHPAD_TIPS = [
  ["Type / for every command; /setup re-runs the guide anytime", "输入 / 看全部命令，/setup 可随时重跑引导"],
  ["Ctrl+V pastes; Shift+Enter opens chat with a newline", "Ctrl+V 直接粘贴，Shift+Enter 进入聊天页换行"],
  ["Every param chip is clickable: model · effort · mode · permission", "参数行四段都能点：模型 · 思考深度 · 模式 · 权限"],
] as const;
