import { expect, test } from "bun:test";
import { questionDisplay } from "../../components/native/question-display";

const options = (...labels: string[]) => labels.map(label => ({ label, description: null }));
const app = {
  id: "cua-app-access", header: "Computer use", multiSelect: false,
  question: "Allow computer use to launch if needed, read, capture, and control Google Chrome?",
  detail: "Once allowed, the agent can view and operate this app. You can manage app permissions anytime in plugin settings.",
  options: options("Allow for this session", "Deny", "Always allow", "Always deny"),
  intent: { kind: "approval", approve: "Allow for this session" },
};

test("application consent switches languages without changing protocol labels or order", () => {
  const original = structuredClone(app);
  const zh = questionDisplay(app, true);
  expect(zh.header).toBe("电脑操作");
  expect(zh.question).toContain("启动 Google Chrome");
  expect(zh.detail).toContain("插件设置");
  expect(zh.options.map(o => o.label)).toEqual(["本会话允许", "拒绝", "始终允许", "始终拒绝"]);
  expect(questionDisplay(app, false)).toEqual(original);
  expect(app).toEqual(original);
});

test("session-only permission retains its scope and app name", () => {
  const q = { ...app, question: app.question.replace("Google Chrome", "A (测试)"), options: app.options.slice(0, 2),
    detail: "Once allowed, the agent can view and operate this app for this session." };
  const zh = questionDisplay(q, true);
  expect(zh.question).toContain("A (测试)");
  expect(zh.detail).toContain("本会话内");
  expect(zh.options).toHaveLength(2);
});

test("input consent preserves the interruption and expiration warnings", () => {
  const q = { ...app, id: "cua-system-input", question: "Allow the agent to directly control your keyboard and mouse?",
    detail: "Once allowed, the agent can send keystrokes and move or click the mouse, which may interrupt what you are doing. This permission applies only to this session and expires when you close the session or restart DeepSeek Harness." };
  const zh = questionDisplay(q, true);
  expect(zh.question).toContain("键盘和鼠标");
  expect(zh.detail).toMatch(/打断.*重启.*失效/);
});

test("first-use notices retain platform-specific permissions and acknowledgment value", () => {
  for (const mac of [false, true]) {
    const permissions = mac ? "Computer use needs the Accessibility and Screen Recording permissions. Open Plugin settings and grant them before you start. " : "";
    const q = { id: "cua-first-use", header: "", multiSelect: false, question: "New feature: computer use", options: options("Got it"),
      detail: `DeepSeek Harness can now operate desktop apps for you. ${permissions}You will be asked to approve any app before the agent accesses it, actions run in the background whenever possible without taking over your mouse or keyboard unless you allow it, and pressing Stop in the conversation stops all operations. In Plugins → Computer use, you can turn this feature on or off and configure app permissions and preferences.` };
    const zh = questionDisplay(q, true);
    expect(zh.question).toContain("新功能");
    expect(zh.detail?.includes("屏幕录制")).toBe(mac);
    expect(zh.options[0]?.label).toBe("知道了");
    expect(questionDisplay(q, false).options[0]?.label).toBe("Got it");
    expect(questionDisplay({ ...q, detail: "Other" }, true).question).toBe(q.question);
  }
});

test("unknown questions and new permission warnings remain visible verbatim", () => {
  for (const q of [{ ...app, id: "other" }, { ...app, question: "Other?" }]) expect(questionDisplay(q, true)).toBe(q);
  const q = { ...app, detail: "Additional warning", options: options("New option") };
  expect(questionDisplay(q, true).detail).toBe(q.detail);
  expect(questionDisplay(q, true).options).toEqual(q.options);
});
