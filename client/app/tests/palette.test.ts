import { expect, open, test } from "nsh/test";

for (const platform of ["android", "ios", "windows"] as const) {
  for (const workspace of [true, false]) {
    test(`${platform}: ${workspace ? "workspace" : "model"} picker search focus`, async () => {
      const app = await open("./palette.fixture.tsx", {
        platform,
        width: 390,
        height: 800,
        host: { params: { workspace } },
        reducedMotion: true,
      });
      const search = "label:输入关键词筛选";
      await app.waitFor(search);
      await app.keyboard.press("d");
      expect(app.value(search)).toBe(platform === "windows" ? "d" : "");
      await app.type(search, "e");
      expect(app.value(search)).toBe(platform === "windows" ? "de" : "e");
    });
  }
}

test("workspace picker localizes the automatic name and keeps the original searchable", async () => {
  const app = await open("./palette.fixture.tsx", {
    platform: "windows",
    width: 500,
    height: 800,
    host: { params: { workspace: true } },
    reducedMotion: true,
  });
  await app.waitFor("text:默认工作区");
  expect(app.shows("text:My Project")).toBe(true);
  const search = "label:输入关键词筛选";
  await app.type(search, "默认");
  await app.waitFor("text:My Project", { state: "gone" });
  expect(app.shows("text:默认工作区")).toBe(true);
  await app.clear(search);
  await app.type(search, "default-workspace");
  await app.waitFor("text:默认工作区");
});

for (const [mode, root, label] of [["model", "模型", "DeepSeek-V4.1-Flash"], ["provider", "提供商", "DeepSeek Official"]]) {
  test(`palette breadcrumb: ${mode} restores the group filter`, async () => {
    const app = await open("./palette.fixture.tsx", { platform: "windows", width: 500, height: 800, reducedMotion: true });
    const search = "label:输入关键词筛选";
    await app.waitFor(search);
    await app.press(`id:model-group-${mode}`);
    await app.type(search, "deep");
    expect(app.layout("id:palette-row-icon")?.width).toBe(18);
    await app.press(`text:${label}`);
    await app.waitFor("id:model-group-back");
    expect(app.accessibility("id:model-group-back")?.label).toBe(root);
    expect(app.shows("id:model-group-current")).toBe(true);
    expect(app.shows("text:返回分组")).toBe(false);
    await app.press("id:model-group-back");
    expect(app.value(search)).toBe("deep");
    expect(app.shows("id:model-group-current")).toBe(false);
    expect(app.shows(`text:${label}`)).toBe(true);
  });
}

test("retry a partial catalog without losing the model search", async () => {
  const app = await open("./palette.fixture.tsx", { platform: "windows", width: 390, height: 720, reducedMotion: true });
  await app.waitFor("text:部分提供商不可用");
  await app.type("label:输入关键词筛选", "deep");
  await app.press("id:model-catalog-retry");
  await app.waitFor("id:model-catalog-retry", { state: "gone" });
  expect(app.value("label:输入关键词筛选")).toBe("deep");
  expect(app.shows("text:DeepSeek-V4.1-Flash")).toBe(true);
});
