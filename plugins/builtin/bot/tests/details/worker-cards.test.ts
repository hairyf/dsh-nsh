import { expect, open, test } from "nsh/test";

const fixture = "../fixtures/visual.fixture.tsx";
const host = { params: { workers: true, router: true, workerCards: true } };

test("Worker receipts preview files and preserve the answer when retrying inline", async () => {
  const app = await open(fixture, {
    platform: "windows",
    width: 1410,
    height: 950,
    colorScheme: "dark",
    reducedMotion: true,
    host,
  });
  await app.setLifecycle("inactive");
  await app.waitFor("id:bot-worker-card-review");
  await app.setLifecycle("active");
  await app.waitFor("text:检查报告");
  expect(app.shows("text:Live voice")).toBe(false);
  await app.press("id:bot-worker-file-review-0");
  await app.waitFor("text:Worker artifact contents");
  await app.press("id:bot-worker-preview-close");
  await app.type("id:bot-worker-reply-plan", "Friday");
  await app.press("id:bot-worker-answer-plan");
  await app.waitFor("text:重试");
  expect(app.value("id:bot-worker-reply-plan")).toBe("Friday");
  await app.press("id:bot-worker-answer-plan");
  await app.waitFor("id:bot-worker-card-plan", { state: "gone" });
  expect(app.shows("id:bot-worker-card-review")).toBe(true);
});

test("Worker detail tabs keep separate drafts and close to the last active tab", async () => {
  const app = await open(fixture, {
    platform: "windows",
    width: 1456,
    height: 970,
    colorScheme: "light",
    reducedMotion: true,
    host,
  });
  await app.waitFor("id:bot-worker-open-review");
  await app.press("id:bot-worker-open-review");
  await app.waitFor("text:Request review");
  await app.press("id:bot-worker-tools");
  await app.waitFor("text:Operation 3 · 失败");
  await app.type("id:bot-worker-message", "Review later");
  await app.press("id:bot-worker-back");
  await app.press("id:bot-worker-plan");
  await app.waitFor("text:Request plan");
  expect(app.value("id:bot-worker-message")).toBe("");
  await app.press("id:bot-worker-tab-review");
  await app.waitFor("text:Request review");
  expect(app.value("id:bot-worker-message")).toBe("Review later");
  await app.hover("id:bot-worker-tab-review");
  await app.press("id:bot-worker-close-review");
  await app.waitFor("text:Request plan");
  expect(app.shows("id:bot-worker-tab-review")).toBe(false);
});

for (const platform of ["windows", "android"] as const) {
  test("Worker tabs reorder and remember the order on " + platform, async () => {
    const mobile = platform === "android";
    const app = await open(fixture, {
      platform,
      width: mobile ? 390 : 1220,
      height: 890,
      colorScheme: mobile ? "light" : "dark",
      reducedMotion: true,
      host,
    });
    if (mobile) {
      await app.waitFor("id:bot-main");
      await app.press("id:bot-main");
    }
    await app.waitFor("id:bot-worker-card-plan");
    expect(app.layout("id:bot-worker-answer-plan")?.clipped).toBe(false);
    await app.press("id:bot-details");
    const workers = "id:bot-tab-workers",
      details = "id:bot-tab-details";
    await app.waitFor(workers);
    expect(app.layout(workers)!.x).toBeGreaterThan(app.layout(details)!.x);
    await app.drag(workers, details, { hold: 650 });
    await app.wait(100);
    expect(app.layout(workers)!.x).toBeLessThan(app.layout(details)!.x);
    await app.press("id:bot-close-details");
    await app.press("id:bot-details");
    await app.waitFor(workers);
    await app.wait(100);
    expect(app.layout(workers)!.x).toBeLessThan(app.layout(details)!.x);
    if (mobile) {
      await app.press(workers);
      await app.press("id:bot-worker-plan");
      await app.waitFor("text:Request plan");
      await app.press("id:bot-worker-close-plan");
      await app.waitFor("id:bot-worker-plan");
    }
  });
}
