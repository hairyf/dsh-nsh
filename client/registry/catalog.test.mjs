import { test } from "node:test";
import assert from "node:assert/strict";
import { catalog } from "./catalog.ts";
import { listedPlugins, pluginGroup, pluginRank } from "./plugin-list.ts";
import { pluginCatalog } from "../shared/plugin-catalog.ts";
import { dsBotMeta } from "../../plugins/builtin/bot/meta.ts";
import { thirdKernelMeta } from "../../plugins/builtin/kernel/meta.ts";

const raw = {
  enabled: true,
  installed: true,
  removable: false,
  official: true,
  availability: "ready",
  version: "2",
  rows: [{ rowId: "runtime" }],
  readOnlyReason: "locked",
  error: { code: "offline" },
  installTarget: { spec: "signed-source", version: "2" },
  description: "package description",
  meta: { title: "package title", description: { "zh-CN": "package text" }, other: "preserved" },
};
test("the Web catalog hides runtime packages and the standalone worktree even when installed", () => {
  const hidden = [
    "dsh-base",
    "dsh-web-app",
    "dsh-experimental-tool-worktree",
    "dsh-sdk-preset",
  ].map((id) => ({ ...raw, name: "@deepseek-ai/" + id }));
  const forge = { ...raw, name: "@deepseek-ai/dsh-experimental-forge-bundle" };
  const read = { ...raw, name: "@deepseek-ai/dsh-read-aloud-bundle" };
  const community = { name: "example", installTarget: { spec: "example" } };
  assert.deepEqual(listedPlugins([...hidden, community, forge], []), [community, forge]);
  assert.equal(pluginGroup(forge), "experimental");
  assert.equal(pluginGroup(read), "experimental");
  assert.ok(pluginRank(read) < pluginRank(forge));
  assert.equal(pluginGroup({ name: "@deepseek-ai/dsh-cua" }), "official");
  assert.equal(pluginGroup({ name: "@deepseek-ai/dsh-client-ui-sidechat" }), "official");
  assert.equal(pluginGroup({ name: dsBotMeta.packageName }), "recommended");
});

test("unlisted packages require installation, activation or a live component", () => {
  const item = {
    name: "@deepseek-ai/dsh-experimental-session-search",
    official: true,
    listedByDefault: false,
    rows: [{ entryId: "search" }],
  };
  assert.deepEqual(listedPlugins([item], [{ entryId: "search", enabled: false }]), []);
  assert.deepEqual(listedPlugins([item], [{ entryId: "search", enabled: true }]), [item]);
  for (const flags of [{ installed: true }, { enabled: true }, { listedByDefault: undefined }]) {
    const row = { ...item, ...flags };
    assert.deepEqual(listedPlugins([row], []), [row]);
  }
});

test("project labels survive market refresh, install and disable without altering host data", () => {
  const before = catalog.market([], []);
  for (const adapter of [dsBotMeta, thirdKernelMeta])
    assert.deepEqual(before.find((b) => b.name === adapter.packageName)?.meta, {
      title: adapter.title,
      description: adapter.description,
    });
  for (const initial of before) {
    const item = Object.freeze({ ...raw, name: initial.name });
    const available = { ...item, installed: false, enabled: false, version: "1" };
    for (const row of [
      catalog.display(item),
      catalog.display({ ...item, enabled: false }),
      catalog.market([], [available]).find((b) => b.name === item.name),
      catalog.market([item], [available])[0],
    ]) {
      assert.deepEqual(row.meta, { ...initial.meta, other: "preserved" });
      for (const key of ["title", "description"])
        for (const lang of ["zh", "en"])
          assert.ok(catalog.matches(row, initial.meta[key][lang].toUpperCase(), "", ""));
      assert.ok(catalog.matches(row, item.name, "", ""));
    }
    const merged = catalog.market([item], [available]);
    assert.equal(merged.filter((b) => b.name === item.name).length, 1);
    assert.deepEqual({ ...merged[0], meta: item.meta }, item);
    assert.equal(item.meta.title, "package title");
  }
});
test("unknown packages retain host labels, search and identity", () => {
  const item = { ...raw, name: "unknown-package" };
  assert.equal(catalog.display(item), item);
  assert.equal(catalog.market([], [item])[0], item);
  assert.ok(catalog.matches(item, "package text", "package title", "package text"));
});
test("adapters are matched by package name, not adapter id or source spec", () => {
  const c = pluginCatalog([
    {
      packageName: "@test/package",
      id: "adapter",
      installSpec: "file:path",
      title: { zh: "示例", en: "Example" },
      description: { zh: "测试", en: "Test" },
    },
  ]);
  const [row] = c.market([], []);
  assert.equal(row.installTarget.spec, "file:path");
  assert.equal(row.name, "@test/package");
  assert.equal(c.adapted("adapter"), false);
  assert.equal(c.adapted("file:path"), false);
  assert.equal(c.adapted(row.name), true);
});
