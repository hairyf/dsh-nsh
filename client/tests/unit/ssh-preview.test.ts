import { expect, test } from "bun:test";
import {
  createPreview,
  invalidPreviewPort,
  previewTarget,
  suggestedPort,
  suggestedPreview,
} from "../../app/features/ssh-workspace/preview";
import type { Remote } from "../../app/features/ssh-workspace/rpc";

test("preview accepts only explicit server loopback ports", () => {
  expect(previewTarget("http://localhost:5173/game?a=1#s")).toEqual({
    port: 5173,
    suffix: "/game?a=1#s",
  });
  expect(previewTarget("0.0.0.0:8000")).toEqual({ port: 8000, family: 4, suffix: "/" });
  expect(previewTarget("http://[::1]:8000")?.family).toBe(6);
  expect(previewTarget("3000")).toEqual({ port: 3000, suffix: "/" });
  for (const text of [
    "0",
    "65536",
    "1.2",
    "https://example.org:80",
    "http://other:5000",
    "3000@other",
    "-5",
    "localhost:3000\\@host",
  ]) {
    expect(previewTarget(text)).toBeNull();
  }
  expect(
    suggestedPort([
      { text: "http://localhost:5000", role: "user" },
      { text: "Try http://127.0.0.1:8080/x", role: "assistant" },
    ]),
  ).toBe("8080");
  expect(suggestedPort([{ text: "Visit http://other:1024", role: "assistant" }])).toBe("");
});

function fake() {
  const calls: string[] = [];
  const remote = {
    closed: () => false,
    call: async (action: string, params: { port?: number; id?: string }) => {
      calls.push(action + ":" + (params.port ?? params.id));
      return { id: "ticket-" + params.port, localPort: 45678 };
    },
  } as unknown as Remote;
  return { remote, calls };
}
test("reuses one local listener and releases it on port change and close", async () => {
  const { remote, calls } = fake();
  const p = createPreview(() => remote);
  expect((await p.open(previewTarget("3000/api")!))?.url).toBe("http://127.0.0.1:45678/api");
  await p.open(previewTarget("3000/another")!);
  await p.open(previewTarget("4000")!);
  p.close();
  p.close();
  expect(calls).toEqual([
    "forward:3000",
    "forward:4000",
    "unforward:ticket-3000",
    "unforward:ticket-4000",
  ]);
});
test("a late reply after host switch or tab close is revoked, never shown", async () => {
  for (const close of [false, true]) {
    const { remote, calls } = fake();
    let active = remote;
    const p = createPreview(() => active);
    const opening = p.open(previewTarget("9000")!);
    if (close) p.close();
    else active = fake().remote;
    expect(await opening).toBeNull();
    expect(calls).toEqual(["forward:9000", "unforward:ticket-9000"]);
  }
});

test("remote ports in Chinese messages and Markdown are suggestions only", () => {
  const link = (text: string) => suggestedPort([{ role: "assistant", text }]);
  expect(link("在服务器上打开：http://localhost:5173/game。")).toBe("5173");
  expect(link("服务运行在 `http://127.0.0.1:3000`")).toBe("3000");
  expect(link("已启动 [本地预览](http://[::1]:8080/page)")).toBe("8080");
  for (const text of [
    "http://localhost:0",
    "localhost:300000",
    "https://localhost:8443",
    "localhost:1234@other",
    "127.0.0.1:3300abc",
    "example.localhost:8080",
  ]) {
    expect(link(text)).toBe("");
  }
});

test("invalid SSH port requests do not become external web searches", () => {
  for (const text of [
    "0",
    "65536",
    "-1",
    "localhost:",
    "http://127.0.0.1:0/a",
    "[::1]:70000",
    "localhost:bad",
  ])
    expect(invalidPreviewPort(text)).toBe(true);
  for (const text of [
    "",
    "8080",
    "localhost:5173/app",
    "http://example.com",
    "port 3000",
    "2026 report",
    "http://localhost:3000/page?q=1",
  ])
    expect(invalidPreviewPort(text)).toBe(false);
});

test("suggested preview preserves explicit IPv4 and IPv6 address families identically to manual input", async () => {
  for (const [url, expectedPort, expectedFamily] of [
    ["http://[::1]:8080", "8080", 6],
    ["http://127.0.0.1:8080/app", "8080", 4],
    ["http://0.0.0.0:3000", "3000", 4],
    ["http://localhost:5173", "5173", undefined],
  ] as const) {
    const suggestion = suggestedPreview([{ role: "assistant", text: `Ready at ${url}` }]);
    expect(suggestion?.port).toBe(expectedPort);
    const manualCalls: Array<{ port: number; family?: 4 | 6 }> = [];
    const suggestionCalls: Array<{ port: number; family?: 4 | 6 }> = [];
    const makeRemote = (log: Array<{ port: number; family?: 4 | 6 }>) =>
      ({
        closed: () => false,
        call: async (action: string, params: { port: number; family?: 4 | 6 }) => {
          if (action === "forward") log.push({ port: params.port, family: params.family });
          return { id: "t", localPort: 45000 };
        },
      }) as unknown as Remote;

    const pManual = createPreview(() => makeRemote(manualCalls));
    const pSuggest = createPreview(() => makeRemote(suggestionCalls));
    await pManual.open(previewTarget(url)!);
    await pSuggest.open(previewTarget(suggestion!.target)!);
    expect(suggestionCalls).toEqual([{ port: Number(expectedPort), family: expectedFamily }]);
    expect(suggestionCalls).toEqual(manualCalls);
  }
});
