import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { watchFiles } from "./rewind-files.mjs";

function fixture(t) {
  const home = fs.mkdtempSync(path.join(tmpdir(), "nsh-rewind-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const cwd = path.join(home, "workspace");
  fs.mkdirSync(cwd);
  const session = { id: "session", header: {} };
  const dir = path.join(
    home,
    "nsh-rewind-v1",
    createHash("sha256").update(session.id).digest("hex"),
  );
  const hooks = {};
  const ctx = {
    on(event, handler) {
      hooks[event] = handler;
    },
    inject(_services, init) {
      init(ctx);
    },
    workingDirectory: { ensure: async () => cwd },
    fs: {
      resolve: async (name) => ({ displayPath: path.resolve(cwd, name) }),
      processPathFromHostPath: (name) => name,
    },
    logger: { warn: assert.fail },
  };
  const start = () => watchFiles(ctx, { home });
  start();
  const prompt = (id) =>
    hooks["agent/pre-step"]({ agent: { session } }, async () => ({
      kind: "enter",
      messages: [{ id, source: { kind: "user" } }],
    }));
  const tool = (name, args, changes = {}) => {
    const exec = { name, arguments: args, agent: { session } };
    return hooks["tools/execute"](exec, async () => {
      for (const [name, content] of Object.entries(changes)) {
        const displayPath = path.resolve(cwd, name);
        if (content === null) fs.unlinkSync(displayPath);
        else fs.writeFileSync(displayPath, content);
        hooks["fs/observed"]({ displayPath }, {}, exec);
      }
    });
  };
  const points = () =>
    JSON.parse(fs.readFileSync(path.join(dir, "index.json"), "utf8")).checkpoints;
  return { cwd, dir, start, prompt, tool, points };
}

test("rewind captures only observed first touches and tracks files across restart", async (t) => {
  const { cwd, dir, start, prompt, tool, points } = fixture(t);
  fs.writeFileSync(path.join(cwd, "original"), "v1");
  await prompt("first");
  await tool("write", { file_path: "denied" });
  await tool("edit", { file_path: "original" }, { original: "v2" });
  await tool("write", { file_path: "original" }, { original: "v3" });
  const [first] = points();
  assert.deepEqual(
    first.files.map((f) => f.path),
    ["original"],
  );
  assert.equal(fs.readFileSync(path.join(dir, first.files[0].digest), "utf8"), "v1");
  start();
  await prompt("second");
  await tool(
    "apply_patch",
    {
      input: "*** Update File: original\r\n*** Move to: moved\r\n*** Add File: denied",
    },
    { original: null, moved: "v3" },
  );
  const [, second] = points();
  assert.equal(fs.readFileSync(path.join(dir, second.files[0].digest), "utf8"), "v3");
  assert.deepEqual(second.files[1], { kind: "absent", path: "moved" });
  assert.equal(second.files.length, 2);
});

test("rewind keeps parallel mutations and rejects non-workspace paths and hardlinks", async (t) => {
  const { cwd, prompt, tool, points } = fixture(t);
  fs.writeFileSync(path.join(cwd, "a"), "linked");
  fs.linkSync(path.join(cwd, "a"), path.join(cwd, "hardlink"));
  await prompt("message");
  await Promise.all(
    ["a", "b", "c", "../outside"].map((name) =>
      tool("write", { file_path: name }, { [name]: "v2" }),
    ),
  );
  const files = points()[0].files.sort((a, b) => a.path.localeCompare(b.path));
  assert.deepEqual(
    files.map((f) => f.path),
    ["a", "b", "c"],
  );
  assert.equal(files[0].reason, "unsafe");
});
