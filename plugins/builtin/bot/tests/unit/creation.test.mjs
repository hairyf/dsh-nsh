import test from "node:test";
import assert from "node:assert/strict";
import { startModel, modelChoices, freshName, taken, groupDraft } from "../../shared/creation.ts";
import { botApi } from "../../shared/api.ts";
const team = {
  bots: [
    { id: "a", name: "New Bot" },
    { id: "b", name: "new bot 2" },
    { id: "c", name: "A" },
  ],
  models: [
    { ref: "local-cli/x" },
    { ref: "locked", needsKey: true },
    { ref: "one" },
    { ref: "two" },
  ],
  defaultModel: "two",
};
test("new bot starts on usable team preference, DSH default or first nonlocal model", () => {
  assert.equal(startModel({ ...team, prefs: { defaultBotModel: "one" } }), "one");
  assert.equal(startModel({ ...team, prefs: { defaultBotModel: "locked" } }), "two");
  assert.equal(startModel({ ...team, defaultModel: "local-cli/x" }), "one");
  assert.equal(startModel({ ...team, models: team.models.slice(0, 2) }), "");
  assert.deepEqual(modelChoices(team, "local-cli"), [{ ref: "local-cli/x" }]);
});
test("new bot names avoid trimmed and case insensitive collisions", () => {
  assert.equal(taken(team, " NEW BOT "), true);
  assert.equal(freshName(team, "New Bot"), "New Bot 3");
});
test("group creation requires two live unique members and puts admin first", () => {
  assert.equal(groupDraft(team, ["a", "a", "gone"], "", ""), null);
  assert.deepEqual(groupDraft(team, ["a", "b", "c"], "c", " Notes "), {
    members: ["c", "a", "b"],
    admin: "c",
    greet: true,
    name: "Notes",
  });
  assert.deepEqual(groupDraft(team, ["b", "a"], "c", "  "), {
    members: ["b", "a"],
    admin: "b",
    greet: true,
  });
});
test("draft bridge preserves bot look and optional unnamed group", async () => {
  const calls = [];
  const api = botApi({
    requestAsync: async (_, { body }) => {
      calls.push(body);
      return { ok: true, value: { id: "created" } };
    },
  });
  const bot = { name: "New Bot", color: "blue", avatar: { shape: "star" }, model: "one" },
    group = groupDraft(team, ["a", "b"], "", "");
  await api.createDraft(bot);
  await api.createDraft(group);
  assert.deepEqual(calls, [
    { endpoint: "create-bot", payload: bot },
    { endpoint: "create-room", payload: group },
  ]);
});

import { nameProblem, nameError, createPayload } from "../../shared/creation.ts";
import {
  applyFolderOp,
  pickedFolders,
  folderName,
  mergeFolderEntries,
} from "../../app/creation/create-folders.ts";
import { importPhotos, loadLibrary } from "../../app/creation/create-photos.ts";
import { groupSender, foldPastedText } from "../../app/creation/create-send.ts";

test("new Bot names are unambiguous in personal and room mentions", () => {
  for (const reserved of [
    "",
    "ALL",
    "everyone",
    "所有人",
    "全体",
    "You",
    "user",
    "bad@name",
    "a`b",
    "a\nb",
  ])
    assert.ok(nameProblem(reserved));
  assert.equal(nameProblem(" New Bot "), undefined);
  assert.match(
    nameError(team, " New Bot ", (_, en) => en),
    /already exists/,
  );
});
const draft = {
  name: "Test",
  look: { shape: "star", color: "red" },
  role: "  ",
  instructions: "",
  model: "",
  workDir: "",
  extraDirs: [],
};
test("bot-draft distinguishes inheritance from an explicit null, normalizes workspace and label", () => {
  const bare = { name: "Test", color: "red", avatar: { shape: "star" } };
  assert.deepEqual(createPayload(draft), bare);
  assert.deepEqual(
    createPayload({
      ...draft,
      role: "  Notes ",
      instructions: " Write ",
      agentPreset: null,
      effort: null,
      workDir: " X ",
      extraDirs: ["X", " Y ", "Y", ""],
      sectionId: "s1",
      brief: "message",
      model: "m",
    }),
    {
      ...bare,
      role: "Notes",
      instructions: "Write",
      agentPreset: null,
      effort: null,
      workDir: "X",
      extraDirs: ["Y"],
      sectionId: "s1",
      brief: "message",
      model: "m",
    },
  );
});
test("only a Router using a built-in model sends its Worker selection", () => {
  const router = {
    ...draft,
    model: "api/model",
    workMode: "router",
    workerModel: "local-codex-cli/default",
  };
  assert.equal(createPayload(router).workMode, "router");
  assert.equal(createPayload(router).workerModel, router.workerModel);
  const inherited = { ...router, workMode: undefined, defaultWorkMode: "router" };
  assert.equal(createPayload(inherited).workMode, "router");
  assert.equal("workMode" in createPayload({ ...inherited, workerModel: undefined }), false);
  const direct = createPayload({ ...inherited, workMode: "direct" });
  assert.equal(direct.workMode, "direct");
  assert.equal("workerModel" in direct, false);
  const local = createPayload({ ...router, model: "local-codex-cli/default" });
  assert.equal("workMode" in local, false);
  assert.equal("workerModel" in local, false);
});
test("the selected local CLI owns the default badge but cannot override a picked character or photo", () => {
  const cli = { ...draft, model: "local-codex-cli/default" };
  assert.match(createPayload(cli).avatar.image, /^data:image\//);
  assert.deepEqual(createPayload({ ...cli, ownLook: true }).avatar, { shape: "star" });
  assert.deepEqual(createPayload({ ...cli, image: "photo" }).avatar, {
    shape: "star",
    image: "photo",
  });
});
test("folder picker keeps implicit roots, distinguishes cancellation and promotes a remaining folder", () => {
  const first = { workDir: "A", extraDirs: ["B"] };
  assert.deepEqual(pickedFolders(first, [], "team"), first);
  assert.deepEqual(pickedFolders(first, ["B", "C"], "team"), { workDir: "B", extraDirs: ["C"] });
  assert.deepEqual(pickedFolders(first, ["team", "C"], "team"), { workDir: "", extraDirs: ["C"] });
  const own = { workDir: "", extraDirs: ["B"] };
  assert.deepEqual(pickedFolders(own, ["C", "C"], ""), { workDir: "", extraDirs: ["C"] });
  assert.deepEqual(pickedFolders(own, ["team"], "team"), { workDir: "", extraDirs: [] });
});

test("folder selection stages extras in order, promotes the first one and restores the implicit team root", () => {
  const teamPath = "C:\\team";
  const root = { workDir: "", extraDirs: [] };
  const add = applyFolderOp(root, {
    type: "addMany",
    teamPath,
    paths: ["A", "B", "A", teamPath],
  });
  assert.deepEqual(add, { workDir: "", extraDirs: ["A", "B"] });
  const off = applyFolderOp(add, { type: "toggleDefault", teamPath });
  assert.deepEqual(off, { workDir: "A", extraDirs: ["B"] });
  const on = applyFolderOp(off, { type: "toggleDefault", teamPath });
  const primary = applyFolderOp(on, { type: "toggle", path: "A", teamPath });
  assert.deepEqual(primary, { workDir: "B", extraDirs: [teamPath] });
  assert.deepEqual(applyFolderOp(primary, { type: "toggle", path: "B", teamPath }), root);
  assert.deepEqual(
    mergeFolderEntries([], ["A", teamPath, "A", "B"], teamPath).map((f) => f.path),
    ["A", "B"],
  );
  assert.equal(folderName("C:\\work\\repo\\"), "repo");
  assert.equal(folderName("/"), "/");
});
test("avatar library rejects only the failed chunk, continues without replay and paginates by host offset", async () => {
  const names = Array.from({ length: 41 }, (_, i) => ({ name: String(i), image: "x" }));
  const calls = [];
  const result = await importPhotos(names, {
    importAvatars: async (items) => {
      calls.push(items.length);
      if (calls.length === 2) throw Error("offline");
      return { imported: items };
    },
  });
  assert.deepEqual(calls, [20, 20, 1]);
  assert.equal(result.imported.length, 21);
  assert.equal(result.failed.length, 20);
  assert.equal(result.failed[0].name, "20");
  assert.equal(result.failed[0].message, "offline");
  const page = await loadLibrary(
    {
      avatarLibrary: async (args) => {
        assert.deepEqual(args, { offset: 24, limit: 24 });
        return { items: names.slice(24), total: 41 };
      },
    },
    { offset: 24 },
  );
  assert.equal(page.next, 41);
});
test("new chat keeps the same room and send identity after a failed first message, resets on success", async () => {
  const requests = [],
    rooms = [];
  const sender = groupSender({
    createDraft: async (args) => {
      rooms.push(args);
      return { id: "r" + rooms.length };
    },
    send: async (...args) => {
      requests.push(args);
      if (requests.length === 1) throw Error("offline");
    },
  });
  const room = () => sender.roomFor(["a", "b"], { admin: "a", sectionId: "s" });
  await assert.rejects(sender.send((await room()).id, "hello"), /offline/);
  await sender.send((await room()).id, "hello");
  await sender.send((await room()).id, "hello");
  assert.deepEqual(rooms, [{ members: ["a", "b"], admin: "a", sectionId: "s" }]);
  assert.deepEqual(requests[0], requests[1]);
  assert.notEqual(requests[1][2], requests[2][2]);
  await sender.roomFor(["a", "b"], { admin: "a", greet: true });
  assert.equal(rooms[1].greet, true);
  assert.equal(foldPastedText("a".repeat(1500)), null);
  assert.equal(foldPastedText("x".repeat(1501)), "x".repeat(1501));
});
