import "./mock-conversation-cache";
import { test, expect, mock } from "bun:test";
import { IMAGE_LIMIT, imageUploads, pastedTextFile, readDraftFiles, readPasteFiles, validateImages, type DraftImage } from "../../shared/prompt-images.ts";
import { localDropPath, readDroppedFiles } from "../../shared/file-drop.ts";
import { sessionToken } from "../../shared/prompt-images.ts";

test("session references escape display labels and serialize opaque JSON IDs as canonical DSH URIs", () => {
  expect(sessionToken("历史/😀", "Special]\\title")).toBe("@[Special\\]\\\\title](dsh-session:IuWOhuWPsi_wn5iAIg)");
});

// No clipboard, network, model or persisted state. Exercise the same session
// methods as the TUI with a memory-only signal and an explicit RPC recorder.
mock.module("nsh", () => ({
  signal<T>(initial: T) {
    let current = initial;
    return Object.assign(() => current, {
      set(value: T) { current = value; },
      update(change: (value: T) => T) { current = change(current); },
    });
  },
}));
const { createSessions } = await import("../../shared/sessions.ts");
const image = (): DraftImage => ({ mediaType: "image/png", size: 8, data: "iVBORw0KGgo=" });

function fixture(generationDelivery?: "queue" | "steer") {
  const calls: { action: string; params: Record<string, unknown> }[] = [];
  const mode = {
    pending: false,
    uploadFails: false,
    unknown: false,
    remove: async () => [] as unknown[],
  };
  let next = 0;
  function request(action: string, params: Record<string, unknown> = {}) {
    calls.push({ action, params });
    switch (action) {
      case "sessions/create": return { id: "new", backend: "dsh" };
      case "sessions/get":
        if (mode.pending) throw new Error("session/snapshot-pending");
        return { sessionId: params.sessionId, backend: "dsh", questions: [], approvals: [] };
      case "sessions/requestId": return `req-${++next}`;
      case "sessions/uploadFile":
      case "sessions/uploadImage":
        if (mode.uploadFails) throw new Error("image/rejected");
        return { type: "file", receiptId: `receipt-${next}` };
      case "sessions/prompt":
        if (mode.unknown) throw new Error("session/outcome-unknown: connection lost");
        return { sessionId: params.sessionId, backend: "dsh", questions: [], approvals: [] };
      default: throw new Error(`Unexpected action ${action}`);
    }
  }
  async function requestAsync(action: string, params: Record<string, unknown>) {
    calls.push({ action, params });
    if (action === "sessions/updateQueue" && params.op === "remove") return mode.remove();
    if (action === "sessions/attachment") return "data:image/png;base64," + image().data;
    throw new Error("Missing file");
  }
  const bridge = {
    request,
    requestAsync,
    call: request,
    showNotice() {},
    snapshot: { sessions: [], workspaces: [] },
  };
  type Args = Parameters<typeof createSessions>;
  const chat = createSessions(
    bridge as Args[0],
    () => ({ lang: "en", generationDelivery }) as ReturnType<Args[1]>,
    () => ({ connected: true }) as ReturnType<Args[2]>,
  );
  const sent = () => calls.filter((c) => c.action === "sessions/prompt").map((c) => c.params);
  const uploads = () =>
    calls.filter((c) => c.action === "sessions/uploadImage").map((c) => c.params);
  return { chat, calls, sent, uploads, mode };
}

test("running messages use the saved delivery setting and session overrides stay local", () => {
  const { chat, sent } = fixture("queue");
  chat.submit("start");
  const running = () => chat.transcript.update((t) => ({ ...t, running: true }));
  running();
  chat.attachImages([image()]);
  chat.submit("later", undefined, true);
  expect(sent()[1].attachments).toHaveLength(1);
  running();
  chat.sendMode.set("steer");
  chat.submit("now");
  chat.selectSession("other");
  running();
  chat.submit("another");
  expect(sent().map((p) => [p.sessionId, p.mode])).toEqual([
    ["new", "steer"],
    ["new", "queue"],
    ["new", "steer"],
    ["other", "queue"],
  ]);
});

test("withdrawal stages all images on the originating draft only after Host confirmation", async () => {
  const { chat, sent, mode, uploads } = fixture();
  chat.submit("start");
  const row = {
    id: "held",
    inboxId: "held",
    requestId: "pending",
    sourceKind: "user",
    mode: "queue",
    slot: "next-turn",
    failed: false,
    failureSeq: null,
    createdAt: 1,
    text: "",
    attachments: ["first", "second"].map((attachmentId) => ({
      type: "image",
      attachment: { attachmentId, bytes: 8, mediaType: "image/png" },
    })),
  };
  chat.transcript.update((state) => ({ ...state, queue: [row] }));
  chat.draft.set("keep");
  chat.attachImages([image()]);
  mode.remove = async () => {
    throw Error("session/queue-item-not-found");
  };
  expect(await chat.recallQueued(row)).toBe(false);
  expect(chat.draftImages()).toHaveLength(1);
  const pending = Promise.withResolvers<unknown[]>();
  const started = Promise.withResolvers<void>();
  mode.remove = () => {
    started.resolve();
    return pending.promise;
  };
  const recall = chat.recallQueued(row);
  await started.promise;
  expect(await chat.recallQueued(row)).toBe(false);
  chat.selectSession("other");
  chat.draft.set("elsewhere");
  pending.resolve([]);
  expect(await recall).toBe(true);
  expect(chat.draft()).toBe("elsewhere");
  expect(chat.draftImages()).toHaveLength(0);
  chat.selectSession("new");
  expect(chat.draft()).toBe("keep");
  expect(chat.draftImages()).toHaveLength(3);
  expect(sent()).toHaveLength(1);
  chat.removeImage(0);
  chat.submit("keep", "queue", true);
  expect(uploads()).toHaveLength(2);
  expect(sent()[1].attachments).toHaveLength(2);
});

test("a leading ! is ordinary text in the same DSH chat", () => {
  const { chat, calls, sent } = fixture();
  chat.submit("hello");
  chat.submit("!pwd");
  const created = calls.filter(c => c.action === "sessions/create");
  expect(created).toHaveLength(1);
  expect(created[0].params).not.toHaveProperty("backend");
  expect(sent().map(p => p.text)).toEqual(["hello", "!pwd"]);
});

test("clipboard bytes are session-local and removable; only Send uploads, including an image-only draft", () => {
  const { chat, calls, uploads, sent } = fixture();
  chat.attachImages([image(), image()]);
  chat.removeImage(0);
  expect(calls).toHaveLength(0);
  chat.selectSession("other");
  expect(chat.draftImages()).toHaveLength(0);
  chat.newDraft();
  expect(chat.draftImages()).toHaveLength(1);
  expect(chat.submit("programmatic text")).toBeNull();
  expect(chat.submit("/help", "queue", true)).toBeNull();
  expect(uploads()).toHaveLength(0);
  chat.submit("", "queue", true);
  expect(uploads()).toEqual([{ sessionId: "new", data: image().data, mediaType: "image/png" }]);
  expect(sent()).toEqual([{ sessionId: "new", text: "", mode: "queue", requestId: "req-1", attachments: [{ type: "file", receiptId: "receipt-1" }] }]);
  expect(chat.draftImages()).toHaveLength(0);
  expect(chat.inputHistory()).toEqual([]);
});

test("long paste keeps original UTF-8 bytes in the draft and sends only its receipt and caption", () => {
  const { chat, calls, sent } = fixture();
  const text = "  中文\r\n🧪\t".repeat(1000);
  const file = pastedTextFile(text);
  expect(file.size).toBe(Buffer.byteLength(text));
  expect(file.pasted?.preview.startsWith("中文 🧪 中文")).toBe(true);
  expect(file.pasted?.text).toBe(text);
  expect(pastedTextFile(text, [file]).name).toBe("Pasted text (2).txt");
  chat.attachImages([file]);
  expect(calls).toHaveLength(0);
  chat.submit("caption", "steer", true);
  expect(calls.find(c => c.action === "sessions/uploadFile")?.params).toEqual({
    sessionId: "new", name: "Pasted text.txt", mediaType: "text/plain", data: Buffer.from(text).toString("base64"),
  });
  expect(sent()[0].text).toBe("caption");
  expect(sent()[0].attachments).toEqual([{ type: "file", receiptId: "receipt-1" }]);
  expect(chat.inputHistory()).toEqual(["caption"]);
  expect(chat.draftImages()).toHaveLength(0);
  expect(chat.recentFiles("req-1")).toEqual([file]);
  chat.selectSession("other");
  expect(chat.recentFiles("req-1")).toEqual([]);
  chat.selectSession("new");
  chat.switchOwner("another-device");
  expect(chat.recentFiles("req-1")).toEqual([]);
});

test("pasted text previews respect code point boundaries and the editor length limit", () => {
  const text = "x".repeat(78) + "🧪" + "y".repeat(24920);
  const paste = pastedTextFile(text);
  expect(paste.pasted?.preview).toBe("x".repeat(78) + "…");
  expect(paste.pasted?.text).toBe(text);
  const larger = pastedTextFile(text + "z");
  expect(larger.pasted?.text).toBeUndefined();
  expect(Buffer.from(larger.data, "base64").toString()).toBe(text + "z");
  expect(() => pastedTextFile("文".repeat(Math.ceil(IMAGE_LIMIT / 3)))).toThrow("image/too-large");
});

test("mixed file drafts use typed uploads and only receipts reach the prompt", async () => {
  const { chat, calls, sent, mode } = fixture();
  const files = await readDraftFiles([
    new File(["%PDF"], "notes.pdf"), new File(["png"], "photo.PNG"),
    new File(["PK"], "报告 1.DOCX", { type: "application/octet-stream" }),
  ]);
  expect(files[2].mediaType).toBe("application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  chat.attachImages(files);
  expect(calls).toHaveLength(0);
  mode.unknown = true;
  chat.submit("", "steer", true);
  mode.unknown = false;
  chat.submit("", "steer", true);
  expect(calls.filter(c => c.action.startsWith("sessions/upload")).map(c => [c.action, c.params.name])).toEqual([
    ["sessions/uploadFile", "notes.pdf"], ["sessions/uploadImage", "photo.PNG"],
    ["sessions/uploadFile", "报告 1.DOCX"],
  ]);
  expect(sent()[0]).toEqual(sent()[1]);
  expect(JSON.stringify(sent())).not.toContain(files[0].data);
  expect(chat.draftImages()).toHaveLength(0);
  await expect(readDraftFiles([new File(["bad"], "../notes.pdf")])).rejects.toThrow("image/unsupported");
});

test("folder drops travel as path mentions and mixed drafts preserve file receipt order on retry", async () => {
  const { chat, mode, calls, sent } = fixture();
  const folder = new URL("./", import.meta.url).href;
  const source = new URL("./prompt-images.test.ts", import.meta.url).href;
  const store = {
    ...chat, deviceScope: () => JSON.stringify(["local", "test"]), workspaces: () => [],
  } as unknown as Parameters<typeof readDroppedFiles>[0];
  const dropped = await readDroppedFiles(store, [new File(["png"], "icon.png")], [folder, source], () => true);
  expect(dropped.map(item => item.name)).toEqual(["icon.png", "unit", "prompt-images.test.ts"]);
  chat.attachImages(dropped);
  mode.unknown = true;
  chat.submit("Review", "steer", true);
  mode.unknown = false;
  chat.submit("Review", "steer", true);
  expect(calls.filter(c => c.action.startsWith("sessions/upload")).map(c => c.params.name)).toEqual(["icon.png", "prompt-images.test.ts"]);
  expect(sent()[0]).toEqual(sent()[1]);
  expect(sent()[0].text).toContain("Review\n\n@");
  expect(sent()[0].text).toContain(localDropPath(folder));
  expect(sent()[0].attachments).toHaveLength(2);
  expect(chat.recentFiles("req-1")).toEqual([dropped[0], dropped[2]]);
  expect(chat.inputHistory()).toEqual(["Review"]);
  expect(chat.draftImages()).toHaveLength(0);
  chat.attachImages([{ ...dropped[1], directory: "C:/My Folder" }]);
  chat.submit("", "queue", true);
  expect(sent()[2].text).toBe('@"C:/My Folder"');
  expect(sent()[2]).not.toHaveProperty("attachments");
  await expect(readDroppedFiles({ ...store, deviceScope: () => "remote" }, [], [folder], () => true)).rejects.toThrow("file/remote-folder");
});

test("removing a pending first attachment cancels delivery instead of sending a text-only prompt", () => {
  const { chat, mode, uploads, sent } = fixture();
  mode.pending = true;
  chat.draft.set("look");
  chat.attachImages([image()]);
  chat.submit("look", "steer", true);
  expect(chat.sending()).toBe(true);
  chat.removeImage(0);
  mode.pending = false;
  chat.refreshActiveTranscript();
  expect(chat.sending()).toBe(false);
  expect(chat.draft()).toBe("look");
  expect(uploads()).toHaveLength(0);
  expect(sent()).toHaveLength(0);
});

test("upload refusal preserves the draft; uncertain prompt retry keeps request id and receipt", () => {
  const { chat, mode, uploads, sent } = fixture();
  mode.uploadFails = true;
  chat.draft.set("look");
  chat.attachImages([image()]);
  chat.submit("look", "steer", true);
  expect(chat.draft()).toBe("look");
  expect(chat.draftImages()).toHaveLength(1);
  expect(sent()).toHaveLength(0);
  mode.uploadFails = false;
  mode.unknown = true;
  chat.submit("look", "steer", true);
  expect(chat.draftImages()).toHaveLength(1);
  mode.unknown = false;
  chat.submit("look", "steer", true);
  expect(uploads()).toHaveLength(2);
  expect(sent()).toHaveLength(2);
  expect(sent()[0]).toEqual(sent()[1]);
  expect(chat.inputHistory()).toEqual(["look"]);
  expect(chat.draftImages()).toHaveLength(0);
});

test("limits are atomic and receipts cannot migrate between sessions", () => {
  const png = image();
  const large = { ...png, size: IMAGE_LIMIT };
  validateImages([large, large]);
  expect(() => validateImages([large, large, png])).toThrow("image/total");
  expect(() => validateImages([png, png, png, png, png])).toThrow("image/count");
  expect(() => validateImages([{ ...large, size: IMAGE_LIMIT + 1 }])).toThrow("image/too-large");
  expect(() => validateImages([{ ...png, mediaType: "image/svg+xml" }])).toThrow("image/unsupported");
  const cache = imageUploads();
  let n = 0;
  const upload = () => ({ type: "file" as const, receiptId: String(++n) });
  expect(cache.stage("a", [png], upload)[0].receiptId).toBe("1");
  expect(cache.stage("b", [png], upload)[0].receiptId).toBe("2");
});

test("native file paste preserves bytes across base64 chunk boundaries", async () => {
  const bytes = Uint8Array.from({ length: 6149 }, (_, i) => i % 256);
  const files = await readPasteFiles([new File([bytes], "test.png", { type: "image/png" })]);
  expect(files[0].data).toBe(Buffer.from(bytes).toString("base64"));
});

test("draft comments are isolated, removable and retryable without additional prompt text", () => {
  const { chat, sent, mode } = fixture();
  const item = { kind: "code", path: "src/a.ts", start: 8, end: 9, side: "old", text: "one\ntwo", comment: "fix this" } as const;
  chat.draft.set("existing");
  chat.addDraftComment(item);
  chat.addDraftComment({...item});
  chat.addDraftComment({ ...item, comment: "remove this" });
  expect(chat.draftComments()).toHaveLength(2);
  chat.removeDraftComment(chat.draftComments()[1]);
  chat.selectSession("other");
  expect(chat.draftComments()).toHaveLength(0);
  chat.newDraft();
  expect(chat.draft()).toBe("existing");
  expect(chat.draftComments()).toEqual([item]);
  chat.draft.set("");
  mode.unknown = true;
  chat.submit("", "steer", true);
  expect(chat.draftComments()).toEqual([item]);
  mode.unknown = false;
  chat.submit("", "steer", true);
  expect(sent()[0]).toEqual(sent()[1]);
  expect(sent()[0].text).toBe("src/a.ts#L8-9 (old)\n```\none\ntwo\n```\nComment: fix this");
  expect(chat.draftComments()).toHaveLength(0);
});
