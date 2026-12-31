import { expect, open, test } from "nsh/test";

test("DS Bot: classic settings sidebar groups business pages and keeps the standard model picker", async () => {
  const app = await open("../fixtures/bot.fixture.tsx", {
    width: 1200,
    height: 960,
    platform: "windows",
  });
  await app.waitFor("text:Atlas");
  await app.press("id:desktop-title-search");
  await app.type("id:bot-search", "Settings");
  await app.press("id:bot-search >> text:Settings");
  await app.waitFor("id:app-settings-display-page");
  await app.waitFor("id:settings-group-ds-bot");
  for (const id of [
    "bot-team-settings",
    "bot-team-close",
    "bot-team-plugins",
    "bot-team-classic",
  ]) {
    expect(app.shows(`id:${id}`)).toBe(false);
  }
  await app.keyboard.press("mod+k");
  expect(app.shows("id:bot-search")).toBe(false);
  await app.press("id:settings-nav-ds-bot-workspace");
  await app.waitFor("id:bot-workspace >> text:work");
  const folder = app.layout("id:bot-workspace")!;
  const folderLabel = app.layout("id:app-ds-bot-workspace-page >> text:Team workspace")!;
  expect(folder.x >= folderLabel.x + folderLabel.width).toBe(true);
  expect(folder.clipped).toBe(false);
  await app.press("id:bot-workspace");
  await app.waitFor("id:bot-workspace-backdrop");
  expect(app.shows("role:switch[Multiple]")).toBe(false);
  await app.press("text:Cancel");
  const workspace = app.layout("id:app-ds-bot-workspace-page")!;
  const sidebar = app.layout("id:settings-sidebar")!;
  expect(workspace.x >= sidebar.x + sidebar.width - 1).toBe(true);
  await app.press("id:settings-nav-ds-bot-models");
  await app.waitFor("id:bot-model");
  expect(app.shows("id:bot-workspace")).toBe(false);
  const model = app.layout("id:bot-model")!;
  const modelLabel = app.layout("id:app-ds-bot-models-page >> text:Default model for new Bots")!;
  expect(model.x >= modelLabel.x + modelLabel.width).toBe(true);
  expect(Math.abs(model.x + model.width - folder.x - folder.width) <= 2).toBe(true);
  expect(model.clipped).toBe(false);
  expect(model.x >= workspace.x && model.x + model.width <= workspace.x + workspace.width).toBe(
    true,
  );
  await app.press("id:bot-model");
  await app.waitFor("id:model-group-model");
  await app.press("id:model-group-provider");
  await app.type("label:Filter choices", "Cloud");
  await app.press("role:option[Cloud]");
  await app.waitFor("text:cloud/default");
  await app.press("id:model-group-back");
  await app.keyboard.press("escape");
  await app.waitFor("id:model-group-model", { state: "gone" });
  await app.press("id:settings-nav-ds-bot-memory");
  await app.waitFor("text:Auto recall");
  await app.waitFor("text:Memory review");
  await app.waitFor("text:Learning");
  const switches = ["Auto recall", "Memory review", "Learning"].map((name) =>
    app.layout(`role:switch[${name}]`)!,
  );
  expect(switches.every((item) => !item.clipped && item.x === switches[0].x)).toBe(true);
  expect(switches[0].y < switches[1].y && switches[1].y < switches[2].y).toBe(true);
  await app.press("id:settings-back-to-app");
  expect(app.shows("id:settings-sidebar")).toBe(false);
  await app.waitFor("text:Atlas");
});

test("DS Bot: compact settings return to the shared directory and reset on reentry", async () => {
  const app = await open("../fixtures/bot.fixture.tsx", {
    width: 390,
    height: 800,
    platform: "android",
    colorScheme: "dark",
  });
  const reopenDrawer = async () => {
    await app.waitFor("id:bot-empty-compose");
    expect(app.shows("id:bot-mobile-drawer")).toBe(false);
    await app.press("id:chat-open-drawer");
    await app.waitFor("id:bot-mobile-drawer >> text:Atlas");
  };
  await app.waitFor("id:bot-mobile-drawer >> text:Atlas");
  await app.press("id:bot-open-search");
  await app.press("id:bot-search >> text:Settings");
  await app.waitFor("id:app-settings-page");
  await app.type("id:settings-search", "Models");
  await app.press("id:settings-entry-ds-bot-models");
  await app.waitFor("id:bot-model");
  const model = app.layout("id:bot-model")!;
  const label = app.layout("id:app-ds-bot-models-page >> text:Default model for new Bots")!;
  expect(model.y >= label.y + label.height).toBe(true);
  expect(model.clipped).toBe(false);
  await app.press("id:bot-model");
  await app.waitFor("id:model-group-provider");
  await app.back();
  await app.waitFor("id:model-group-provider", { state: "gone" });
  await app.press("id:compact-page-back");
  await app.waitFor("id:app-settings-page");
  await app.type("id:settings-search", "learning");
  await app.press("id:settings-entry-ds-bot-memory");
  await app.waitFor("text:Auto recall");
  await app.back();
  await app.waitFor("id:app-settings-page");
  expect(app.shows("id:app-ds-bot-memory-page")).toBe(false);
  await app.back();
  await reopenDrawer();
  await app.press("id:bot-open-search");
  await app.press("id:bot-search >> text:Settings");
  await app.waitFor("id:app-settings-page");
  await app.type("id:settings-search", "folder");
  await app.press("id:settings-entry-ds-bot-workspace");
  await app.waitFor("id:bot-workspace >> text:work");
  const folder = app.layout("id:bot-workspace")!;
  const folderLabel = app.layout("id:app-ds-bot-workspace-page >> text:Team workspace")!;
  expect(folder.y >= folderLabel.y + folderLabel.height).toBe(true);
  expect(folder.clipped).toBe(false);
  await app.press("id:bot-workspace");
  await app.waitFor("id:bot-workspace-backdrop");
  expect(app.shows("role:switch[Multiple]")).toBe(false);
  await app.press("text:Cancel");
  await app.press("id:compact-page-back");
  await app.press("id:compact-page-back");
  await reopenDrawer();
});
