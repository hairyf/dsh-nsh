import { expect, test } from "bun:test";
import {
  createPreview,
  invalidPreviewPort,
  previewTarget,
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
    "http://3000",
    "localhost:3000/app\0",
    "https://example.org:80",
    "http://other:5000",
    "3000@other",
    "-5",
    "localhost:3000\\@host",
  ]) {
    expect(previewTarget(text)).toBeNull();
  }
  expect(
    suggestedPreview([
      { text: "http://localhost:5000", role: "user" },
      { text: "Try http://127.0.0.1:8080/x", role: "assistant" },
    ]),
  ).toEqual({ address: "http://127.0.0.1:8080/x", port: 8080 });
  expect(
    suggestedPreview([{ text: "Visit http://other:1024", role: "assistant" }]),
  ).toBeUndefined();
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

test("preview shortcuts keep the selected service, path, query and hash", async () => {
  const { remote, calls } = fake();
  const preview = createPreview(() => remote);
  const result = suggestedPreview([
    { role: "assistant", text: "localhost:8080/old" },
    { role: "tool", text: "已启动 [本地预览](http://[::1]:3000/docs/page?q=1#intro)。" },
    { role: "user", text: "localhost:8888/new" },
  ]);
  expect(result?.port).toBe(3000);
  const target = previewTarget(result!.address)!;
  expect(target.family).toBe(6);
  expect(calls).toEqual([]);
  expect((await preview.open(target))?.url).toBe("http://127.0.0.1:45678/docs/page?q=1#intro");
  preview.close();
  expect(calls).toEqual(["forward:3000", "unforward:ticket-3000"]);
});

test("remote links in Chinese messages and Markdown are suggestions only", () => {
  const link = (text: string) => suggestedPreview([{ role: "assistant", text }])?.address;
  expect(link("在服务器上打开：http://localhost:5173/game。")).toBe("http://localhost:5173/game");
  expect(link("服务运行在 `http://127.0.0.1:3000`")).toBe("http://127.0.0.1:3000");
  expect(link("已启动 [预览](http://[::1]:8080/a(b)).")).toBe("http://[::1]:8080/a(b)");
  expect(link("“localhost:4000/测试?obj[key]=1”，已上线")).toBe("localhost:4000/测试?obj[key]=1");
  expect(link("URL=http://0.0.0.0:8080/start")).toBe("http://0.0.0.0:8080/start");
  expect(link("**localhost:4000/docs**。")).toBe("localhost:4000/docs");
  expect(link("localhost:3000, localhost:4000/docs.")).toBe("localhost:4000/docs");
  for (const text of [
    "http://localhost:0",
    "localhost:300000",
    "https://localhost:8443",
    "localhost:1234@other",
    "localhost:3000\\@other",
    "localhost:3000.example.org",
    "https://other.example/?next=http://localhost:8080",
    "https://other.example/localhost:8080",
    "example.localhost:3000/" + "a".repeat(5985),
    "127.0.0.1:3300abc",
    "example.localhost:8080",
  ]) {
    expect(link(text)).toBeUndefined();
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
    "http://3000/private",
    "https://localhost:3000/private",
    "127.0.0.1/private?token=abc",
    "3000/path\ninvalid",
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
