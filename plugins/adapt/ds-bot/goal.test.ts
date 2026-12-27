import { expect, open, test, type App } from "nsh/test";

const fixture = "./goal.fixture.tsx";
const desktop = { platform: "windows", width: 1024, height: 768, reducedMotion: true } as const;
const toggle = "id:bot-goal-toggle",
  panel = "id:bot-goal-panel",
  pause = "id:bot-goal-pause-resume",
  stop = "id:bot-goal-stop";

test("群目标：当前阶段 2/2 并非已达成，阶段切换、验收、收起后重入", async () => {
  const app = await open(fixture, desktop);
  await app.waitFor(toggle);
  expect(app.texts("id:bot-goal-title")).toEqual(["发布月报"]);
  expect(app.texts("id:bot-goal-count")).toEqual(["2/2"]);
  expect(app.texts("id:bot-goal-status")).toEqual(["审稿"]);
  expect(app.shows("text:已达成")).toBe(false);
  expect(
    app.layout("id:bot-goal-segment-2")!.width > app.layout("id:bot-goal-segment-1")!.width,
  ).toBe(true);
  expect(app.shows(panel)).toBe(false);
  await app.press(toggle);
  await app.waitFor("text:完成标准：检查数字");
  expect(app.shows("id:bot-goal-segment-1")).toBe(false);
  await app.press("id:bot-goal-stage-1");
  await app.waitFor("text:通过的依据：已收齐");
  await app.press("id:bot-goal-current");
  await app.waitFor("text:校对 核对表格");
  await app.press("id:bot-goal-checks");
  await app.waitFor("text:刊发本月数据");
  expect(app.shows("text:全文复核")).toBe(true);
  await app.press("id:bot-goal-stage-1");
  await app.waitFor("text:通过的依据：已收齐");
  await app.press(stop);
  await app.waitFor("text:确认终止？");
  await app.press(toggle);
  await app.waitFor(panel, { state: "gone" });
  await app.press(toggle);
  await app.waitFor("text:完成标准：检查数字");
  expect(app.shows("text:确认终止？")).toBe(false);
  expect(app.shows("text:全文复核")).toBe(false);
});

async function inspectAndArm(app: App) {
  await app.waitFor("id:bot-goal-stage-1");
  await app.press("id:bot-goal-stage-1");
  await app.waitFor("text:通过的依据：已收齐");
  await app.press("id:bot-goal-checks");
  await app.waitFor("text:全文复核");
  await app.press(stop);
  await app.waitFor("text:确认终止？");
}

test("同目标刷新保留选择和确认，状态变化重置二者但保留验收", async () => {
  const app = await open(fixture, desktop);
  await app.waitFor(toggle);
  await app.press(toggle);
  await inspectAndArm(app);
  await app.keyboard.press("mod+shift+u");
  await app.waitFor("text:月报修订");
  expect(app.shows("text:通过的依据：已收齐")).toBe(true);
  expect(app.shows("text:确认终止？")).toBe(true);
  expect(app.shows("text:全文复核")).toBe(true);
  await app.keyboard.press("mod+shift+p");
  await app.waitFor("text:已暂停 · 审稿");
  expect(app.shows("text:完成标准：检查数字")).toBe(true);
  expect(app.shows("text:确认终止？")).toBe(false);
  expect(app.shows("text:全文复核")).toBe(true);
  expect(app.texts("id:fixture-events")).toEqual(["writes"]);
});

test("目标终止确认在三秒后失效，旧计时器不影响新确认", async () => {
  const app = await open(fixture, { ...desktop, clock: { time: 0 } });
  await app.waitFor(toggle);
  await app.press(toggle);
  await app.waitFor(stop);
  await app.press(stop);
  await app.waitFor("text:确认终止？");
  await app.clock!.fastForward(1500);
  await app.keyboard.press("mod+shift+p");
  await app.waitFor("text:已暂停 · 审稿");
  await app.waitFor("text:确认终止？", { state: "gone" });
  await app.press(stop);
  await app.waitFor("text:确认终止？");
  await app.clock!.fastForward(2000);
  expect(app.shows("text:确认终止？")).toBe(true);
  await app.clock!.fastForward(1000);
  expect(app.shows("text:确认终止？")).toBe(false);
  expect(app.texts("id:fixture-events")).toEqual(["writes"]);
});

test("同群替换目标重置所有临时状态，进入总验收只重置阶段与确认", async () => {
  const app = await open(fixture, desktop);
  await app.waitFor(toggle);
  await app.press(toggle);
  await inspectAndArm(app);
  await app.keyboard.press("mod+shift+n");
  await app.waitFor("text:下期月报");
  expect(app.shows("text:完成标准：检查数字")).toBe(true);
  expect(app.shows("text:确认终止？")).toBe(false);
  expect(app.shows("text:全文复核")).toBe(false);
  await inspectAndArm(app);
  await app.keyboard.press("mod+shift+g");
  await app.waitFor("text:总验收");
  expect(app.shows("text:通过的依据：已收齐")).toBe(false);
  expect(app.shows("text:确认终止？")).toBe(false);
  expect(app.shows("text:全文复核")).toBe(true);
  expect(app.texts("id:fixture-events")).toEqual(["writes"]);
});

test("总验收和已达成分开；切群、私聊不继承旧目标或展开状态", async () => {
  const app = await open(fixture, desktop);
  await app.waitFor(toggle);
  await app.keyboard.press("mod+shift+g");
  await app.waitFor("text:总验收");
  expect(app.shows("text:已达成")).toBe(false);
  await app.press(toggle);
  await app.waitFor(panel);
  await app.keyboard.press("mod+shift+j");
  await app.waitFor("text:已达成");
  expect(app.texts("id:bot-goal-title")).toEqual(["整理旧刊"]);
  expect(app.texts("id:bot-goal-count")).toEqual(["2/2"]);
  expect(app.shows(panel)).toBe(false);
  await app.press(toggle);
  await app.waitFor("text:归档完成");
  await app.keyboard.press("mod+shift+b");
  await app.waitFor(toggle, { state: "gone" });
  expect(app.shows("id:bot-goal-title")).toBe(false);
  await app.keyboard.press("mod+shift+k");
  await app.waitFor("text:总验收");
  expect(app.shows(panel)).toBe(false);
});

test("目标操作走目标 ID，停止工作独立；二次确认终止后按通过数显示并可清空", async () => {
  const app = await open(fixture, desktop);
  await app.waitFor(toggle);
  await app.press(toggle);
  await app.waitFor(pause);
  await app.press(pause);
  await app.waitFor("text:已暂停 · 审稿");
  await app.press("id:bot-goal-stop-work");
  await app.waitFor("id:bot-goal-stop-work", { state: "gone" });
  await app.press(pause);
  await app.waitFor("text:暂停");
  await app.press(stop);
  await app.waitFor("text:确认终止？");
  const before = "writes/r:release:pause/r:-:stop-room-work/r:release:resume";
  expect(app.texts("id:fixture-events")).toEqual([before]);
  await app.press(stop);
  await app.waitFor("text:用户终止");
  expect(app.texts("id:bot-goal-count")).toEqual(["1/2"]);
  await app.press("id:bot-goal-clear");
  await app.waitFor(toggle, { state: "gone" });
  expect(app.shows("text:编辑组")).toBe(true);
  expect(app.texts("id:fixture-events")).toEqual([before + "/r:release:stop/r:release:clear"]);
});

test("只读可查看阶段与验收，但暂停和终止禁用且不发请求", async () => {
  const app = await open(fixture, desktop);
  await app.waitFor(toggle);
  await app.keyboard.press("mod+shift+r");
  await app.press(toggle);
  await app.waitFor(pause);
  expect(app.enabled(pause)).toBe(false);
  expect(app.enabled(stop)).toBe(false);
  await expect(app.press(pause)).rejects.toMatchObject({ code: "ERR_NSH_TEST_DISABLED" });
  await app.press("id:bot-goal-stage-1");
  await app.waitFor("text:通过的依据：已收齐");
  await app.press("id:bot-goal-checks");
  await app.waitFor("text:全文复核");
  expect(app.texts("id:fixture-events")).toEqual(["writes"]);
});

test("目标操作被拒不误改状态，可重新提交", async () => {
  const app = await open(fixture, desktop);
  await app.waitFor(toggle);
  await app.keyboard.press("mod+shift+f");
  await app.press(toggle);
  await app.waitFor(pause);
  await app.press(pause);
  await app.waitFor("text:目标已变化");
  expect(app.texts("id:bot-goal-status")).toEqual(["审稿"]);
  await app.press(pause);
  await app.waitFor("text:已暂停 · 审稿");
});

test("移动窄屏深色群目标：计数、进度及展开面板不越界", async () => {
  const app = await open(fixture, {
    platform: "ios",
    width: 375,
    height: 812,
    colorScheme: "dark",
    reducedMotion: true,
  });
  await app.waitFor(toggle);
  const back = app.layout("id:bot-back")!,
    search = app.layout("id:bot-group-search")!,
    count = app.layout("id:bot-goal-count")!;
  expect(count.x > back.x + back.width && count.x + count.width <= search.x).toBe(true);
  expect(app.shows("id:bot-goal-segment-2")).toBe(true);
  await app.press(toggle);
  await app.waitFor(panel);
  const frame = app.layout(panel)!;
  expect(frame.x >= 0 && frame.x + frame.width <= 375 && frame.height > 0).toBe(true);
  await app.press("id:bot-goal-stage-1");
  await app.waitFor("text:通过的依据：已收齐");
  await app.press(toggle);
  await app.waitFor(panel, { state: "gone" });
});
