import assert from "node:assert/strict";
import { test } from "bun:test";
import { choiceLabel, choiceText, selectablePreset } from "../../shared/choice-labels.ts";

test("mode pickers hide internal IDs while retaining custom names and active labels", () => {
  for (const id of ["reception", "orchestrator", "manager", "browser"]) {
    assert.equal(selectablePreset({ id }), false);
    assert.equal(choiceLabel("preset", id, "en", "Active"), "Active");
  }
  const custom = { id: "custom-browser", label: "Browser" };
  assert.equal(selectablePreset(custom), true);
});

test("preset and permission menus localize display names but keep searchable catalog IDs", () => {
  for (const [kind, id, en, zh] of [
    ["preset", "standard", "Standard", "标准模式"], ["preset", "chat", "Chat", "聊天模式"],
    ["preset", "ptc", "PTC", "PTC 模式"], ["preset", "minimal", "Minimal", "极简模式"], ["preset", "cordis", "Cordis", "创造模式"],
    ["permission", "read-only", "Read Only", "只读"], ["permission", "workspace-write", "Workspace Write", "工作区读写"],
    ["permission", "auto", "Auto Review", "自动审核"], ["permission", "danger-full-access", "Full Access", "完全访问"],
  ]) {
    const item = Object.freeze({ id, label: id, description: "test" });
    for (const [lang, name] of [["en", en], ["zh-CN", zh]]) {
      const display = choiceText(kind, item, lang);
      assert.equal(display.label, name);
      for (const key of [id, en, zh]) assert.ok(display.keywords.includes(key));
    }
  }
  assert.equal(choiceLabel("preset", "custom", "en"), "Custom");
  assert.equal(choiceLabel("preset", "custom", "zh-CN", "My SDK"), "My SDK");
});
