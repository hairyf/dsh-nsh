import { expect, test } from "bun:test";
import { botApi } from "../../shared/api";
import { catalog, accepts, loadSettings } from "../../shared/intent/catalog";
import { changed, commit, hasSecret, preview, propose } from "../../app/intent/plan";
import type { Team } from "../../shared/api";

function setup() {
  const calls: { endpoint: string; payload: Record<string, unknown> }[] = [];
  const local = { colorScheme: "dark", chatTextSize: "normal", personalInstructions: "private" };
  const voice = {
    prefs: { liveEngine: "cascade", liveInputMode: "ptt", openaiRealtimeVoice: "cedar" },
    realtime: {
      wsRelay: true,
      openai: { voices: ["cedar", "alloy"], configured: true },
      gemini: { configured: false, voices: [] },
    },
  };
  const team = {
    revision: 1,
    bots: [],
    releaseNotes: { current: "0.5.0-alpha.5" },
    models: [
      { ref: "openai/mini", name: "Mini", token: "hidden" },
      { ref: "local-demo/default", name: "Demo" },
      { ref: "locked/1", name: "Other", needsKey: true },
    ],
    prefs: { memoryAutoRecall: true, secret: "hello-secret" },
  };
  const api = botApi({
    requestAsync: async (_, { body }) => {
      const { endpoint, payload } = body;
      calls.push({ endpoint, payload });
      if (endpoint === "state") return { ok: true, value: team };
      if (endpoint === "voice-status") return { ok: true, value: voice };
      if (endpoint === "set-prefs") Object.assign(team.prefs, payload);
      if (endpoint === "voice-config") Object.assign(voice.prefs, payload);
      if (endpoint === "settings-intent")
        return {
          ok: true,
          value: {
            items: [
              { id: "secret", value: "no" },
              { id: "memoryAutoRecall", value: false },
              { id: "memoryAutoRecall", value: true },
              { id: "defaultBotModel", value: "openai/mini" },
              { id: "chatTextSize", value: "large" },
              { id: "liveEngine", value: "gemini" },
              { id: "liveInputMode", value: "vad" },
              { id: "go:providers", value: "https://example.invalid" },
            ],
          },
        };
      return { ok: true, value: true };
    },
  } as never);
  const current = () =>
    catalog(
      { settings: () => local, updateSettings: (patch) => Object.assign(local, patch) } as never,
      api,
      team,
      voice as never,
      [],
      (_, en) => en,
    );
  return { api, team, local, current, calls, voice };
}

test("only opt-in settings and usable models are sent; the answer cannot execute or redirect", async () => {
  const { api, current, calls } = setup();
  const result = await propose(api, current(), "switch to Mini");
  expect(calls.map((c) => c.endpoint)).toEqual(["settings-intent"]);
  expect(calls[0].payload.models).toEqual([{ ref: "openai/mini", name: "Mini" }]);
  expect(JSON.stringify(calls[0])).not.toMatch(/hidden|private|hello-secret|locked|local-demo/);
  expect(result.rows.filter(changed).map((r) => r.control.spec.id)).toEqual([
    "memoryAutoRecall",
    "defaultBotModel",
    "chatTextSize",
    "liveInputMode",
  ]);
  expect(result.rows.at(-1)?.control.page).toBe("providers");
  expect(result.rows.at(-1)?.value).toBeUndefined();
  expect(preview(current(), "auto recall").map((r) => r.control.spec.id)).toContain(
    "memoryAutoRecall",
  );
});

test("invalid values, unknown credentials and offline voice are not written", async () => {
  const { api, current, calls } = setup();
  const state = current();
  for (const word of [
    "a token: abc",
    "更新密钥为 hello",
    "sk-0123456789abcdefghijklmn",
    "Bearer short",
    "sk-abcdefghijklmnopqrst",
    '{"api_key":"abc"}',
    "Authorization: xyz",
  ]) {
    expect(hasSecret(word)).toBe(true);
    await expect(propose(api, state, word)).rejects.toThrow();
  }
  expect(calls).toHaveLength(0);
  const hours = state.controls.get("restHours")!.spec;
  for (const value of [null, 24, "3", -1, 2.5, Infinity])
    expect(accepts(hours, value, [])).toBe(false);
  expect(accepts(hours, "24", [])).toBe(true);
  const limit = state.controls.get("memory-limit-team")!.spec;
  for (const value of [null, "1000", -1, 2500, Infinity, 201000])
    expect(accepts(limit, value, [])).toBe(false);
  expect(accepts(limit, 12000, [])).toBe(true);
  expect(state.controls.has("learning")).toBe(false);
  expect(state.controls.has("memoryReview")).toBe(false);
  await commit(
    [
      { control: state.controls.get("restHours")!, value: "24" },
      { control: state.controls.get("memory-limit-team")!, value: 12000 },
    ],
    async () => current(),
    () => true,
  );
  expect(calls[0]).toEqual({
    endpoint: "set-prefs",
    payload: { restHours: 24, memoryLimits: { team: 12000 } },
  });
  const remote = await loadSettings({
    call: async (endpoint: string) => {
      if (endpoint === "voice-status") throw Error("denied");
      return { bots: [] };
    },
  } as never);
  expect(remote.voice).toBeUndefined();
});

test("grouped saves validate fresh permissions, active device, model availability and undo", async () => {
  const { api, current, calls, local, team, voice } = setup();
  const result = await propose(api, current(), "set model");
  const changes = result.rows.filter(changed);
  const fresh = async () => current();
  const active = () => true;
  expect(
    (await commit(changes, async () => ({ ...current(), readOnly: true }), active)).conflict,
  ).toBe(true);
  expect((await commit(changes, fresh, () => false)).conflict).toBe(true);
  expect((await commit(changes, async () => ({ ...current(), models: [] }), active)).conflict).toBe(
    true,
  );
  local.chatTextSize = "compact";
  expect((await commit(changes, fresh, active)).conflict).toBe(true);
  local.chatTextSize = "normal";
  expect(calls).toHaveLength(1);
  const result1 = await commit(changes, fresh, active);
  expect(result1.failed).toHaveLength(0);
  expect(result1.undo).toHaveLength(4);
  expect(calls.slice(1)).toEqual([
    { endpoint: "set-prefs", payload: { memoryAutoRecall: false, defaultBotModel: "openai/mini" } },
    { endpoint: "voice-config", payload: { liveInputMode: "vad" } },
  ]);
  expect(local.chatTextSize).toBe("large");
  await commit(changes, fresh, active);
  expect(calls).toHaveLength(3);
  await commit(result1.undo, fresh, active);
  expect(local.chatTextSize).toBe("normal");
  expect(team.prefs.memoryAutoRecall).toBe(true);
  expect(voice.prefs.liveInputMode).toBe("ptt");
});

test("Bot and group suggestions exclude private data and use only the approved entity endpoints", async () => {
  const first = { id: "first", name: "First" };
  const bot = {
    id: "alpha",
    name: "Alpha",
    private: false,
    role: "Editor",
    instructions: "confidential",
    preview: "unread-message",
    pinned: false,
    model: "openai/mini",
  };
  const room = {
    id: "team",
    name: "Writing",
    named: true,
    admin: "alpha",
    mode: "everyone",
    notice: "private-notice",
    hidden: false,
  };
  const team: Team = {
    bots: [
      first,
      bot,
      { id: "locked", private: true, name: "Excluded", role: "Secret" },
      { id: "cli", name: "Local", model: "local-acp/default" },
    ],
    mainBotIds: [first.id],
    mainBotId: first.id,
    rooms: [room],
    models: [{ ref: "openai/mini", name: "Mini" }],
  };
  const writes: unknown[] = [];
  const api = {
    async call(endpoint: string, payload: Record<string, unknown>) {
      if (endpoint === "settings-intent") {
        expect(JSON.stringify(payload)).not.toMatch(
          /locked|Excluded|Secret|confidential|unread-message|private-notice|local-acp/,
        );
        return {
          items: [
            { id: "bot:locked:name", value: "No" },
            { id: "bot:first:hidden", value: true },
            { id: "bot:cli:model", value: "openai/mini" },
            { id: "bot:alpha:name", value: "Echo" },
            { id: "bot:alpha:role", value: "Lead" },
            { id: "bot:alpha:pinned", value: true },
            { id: "room:team:name", value: "Editing" },
            { id: "room:team:mode", value: "admin" },
            { id: "room:team:hidden", value: true },
          ],
        };
      }
      writes.push([endpoint, payload]);
      Object.assign(payload.id === "alpha" ? bot : room, payload);
    },
  } as unknown as ReturnType<typeof botApi>;
  const fresh = async () =>
    catalog({ settings: () => ({}) } as never, api, team, undefined, [], (_, en) => en);
  const state = await fresh();
  const changes = (await propose(api, state, "rename group")).rows.filter(changed);
  expect(changes).toHaveLength(6);
  expect(state.controls.has("bot:first:main")).toBe(false);
  expect(state.controls.has("bot:first:pinned")).toBe(false);
  const active = () => true;
  bot.private = true;
  expect((await commit(changes, fresh, active)).conflict).toBe(true);
  bot.private = false;
  for (const name of ["", "all", "A".repeat(41), "password=abcd"]) {
    expect(
      (
        await commit(
          [{ control: state.controls.get("bot:alpha:name")!, value: name }],
          fresh,
          active,
        )
      ).conflict,
    ).toBe(true);
  }
  expect(
    (
      await commit(
        [
          { control: state.controls.get("bot:alpha:hidden")!, value: true },
          { control: state.controls.get("bot:alpha:main")!, value: true },
        ],
        fresh,
        active,
      )
    ).conflict,
  ).toBe(true);
  expect(writes).toHaveLength(0);
  const result = await commit(changes, fresh, active);
  expect(writes).toEqual([
    ["update-bot", { id: "alpha", name: "Echo", role: "Lead" }],
    ["set-flags", { id: "alpha", pinned: true }],
    ["update-room", { id: "team", name: "Editing", mode: "admin" }],
    ["set-flags", { id: "team", hidden: true }],
  ]);
  await commit(result.undo, fresh, active);
  expect(bot).toMatchObject({ name: "Alpha", role: "Editor", pinned: false });
  expect(room).toMatchObject({ name: "Writing", mode: "everyone", hidden: false });
});
