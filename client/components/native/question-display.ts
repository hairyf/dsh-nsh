import type { UserQuestionItem } from "../../shared/domain-types";

const choices = new Map([
  ["Allow for this session", "本会话允许"], ["Deny", "拒绝"],
  ["Always allow", "始终允许"], ["Always deny", "始终拒绝"],
]);
const appDetails = new Map([
  ["Once allowed, the agent can view and operate this app. You can manage app permissions anytime in plugin settings.",
    "允许后，智能体将能够查看并操作此应用。你可随时在插件设置中管理应用权限。"],
  ["Once allowed, the agent can view and operate this app for this session.",
    "允许后，智能体将能在本会话内查看并操作此应用。"],
]);
const inputDetail = "Once allowed, the agent can send keystrokes and move or click the mouse, which may interrupt what you are doing. This permission applies only to this session and expires when you close the session or restart DeepSeek Harness.";
const lead = "DeepSeek Harness can now operate desktop apps for you.";
const mac = "Computer use needs the Accessibility and Screen Recording permissions. Open Plugin settings and grant them before you start.";
const rest = "You will be asked to approve any app before the agent accesses it, actions run in the background whenever possible without taking over your mouse or keyboard unless you allow it, and pressing Stop in the conversation stops all operations. In Plugins → Computer use, you can turn this feature on or off and configure app permissions and preferences.";

// Match host templates, not just IDs: ordinary questions can reuse the same IDs.
export function questionDisplay(q: UserQuestionItem, zh: boolean): UserQuestionItem {
  if (!zh || q.multiSelect) return q;
  let question: string;
  let detail = q.detail;
  if (q.id === "cua-app-access") {
    const match = /^Allow computer use to launch if needed, read, capture, and control (.+)\?$/.exec(q.question);
    if (!match) return q;
    question = `允许智能体通过电脑操作功能在需要时启动 ${match[1]}，并读取内容、截取画面和控制该应用吗？`;
    if (detail) detail = appDetails.get(detail) ?? detail;
  } else if (q.id === "cua-system-input" && q.question === "Allow the agent to directly control your keyboard and mouse?") {
    question = "允许智能体直接控制你的键盘和鼠标吗？";
    if (detail === inputDetail) detail = "允许后，智能体可直接输入按键、移动和点击鼠标，可能会打断你当前的操作。授权仅在当前会话内有效，关闭会话或重启 DeepSeek Harness 后自动失效。";
  } else if (q.id === "cua-first-use" && !q.intent && q.question === "New feature: computer use" &&
      q.options.length === 1 && q.options[0]?.label === "Got it") {
    const macOS = detail === `${lead} ${mac} ${rest}`;
    if (!macOS && detail !== `${lead} ${rest}`) return q;
    question = "新功能：电脑操作";
    detail = "DeepSeek Harness 现在可以为你操作桌面应用。" +
      (macOS ? "电脑操作需要辅助功能和屏幕录制权限。请先打开插件设置，授予这两项权限。" : "") +
      "智能体访问任何应用前都会征求你的许可。操作会尽量在后台进行，未经允许不会接管你的鼠标或键盘。点击对话中的「停止」即可停止所有操作。你可以在「插件 → 电脑操作」中开关此功能，管理应用权限和偏好设置。";
  } else return q;

  const options = q.options.map(option => ({ ...option,
    label: q.id === "cua-first-use" ? "知道了" : choices.get(option.label) ?? option.label,
  }));
  const header = q.header === q.question ? question : q.header === "Computer use" ? "电脑操作" : q.header;
  return { ...q, header, question, detail, options };
}
