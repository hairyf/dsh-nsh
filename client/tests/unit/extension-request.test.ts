import { expect, test } from "bun:test";
import { extensionRequest } from "../../inject/extension-request";

function fixture() {
  const calls: { action: string; args?: Record<string, unknown> }[] = [];
  let active = true;
  let reply: unknown = { status: 200, body: { ok: true } };
  const store = {
    async requestAsync<T>(action: string, args?: Record<string, unknown>) {
      calls.push({ action, args });
      return reply as T;
    },
  };
  return {
    request: (action: string, args?: Record<string, unknown>) =>
      extensionRequest(store, () => active, action, args),
    calls,
    dispose: () => {
      active = false;
    },
    answer: (value: unknown) => {
      reply = value;
    },
  };
}

test("extension routes preserve the DSH plugin namespace, query, method and JSON carrier", async () => {
  const { request, calls } = fixture();
  expect(await request("/demo/status")).toEqual({ ok: true });
  const posted = {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ affCode: "a+b" }),
  };
  await request("/api/demo/authorize", posted);
  await request("api/demo/logout", { method: "POST" });
  await request("/demo/group", { sessionId: "s", group: 0 });
  await request("/api/demo/billing?start=0", {
    query: { id: ["a/b", "中"], all: false, unused: undefined },
  });
  await request("/unrelated/settings", { method: "PATCH", body: false });
  expect(calls.every((call) => call.action === "extensions/http")).toBe(true);
  expect(calls.map((call) => JSON.parse(JSON.stringify(call.args)))).toEqual([
    { method: "GET", path: "/demo/status" },
    { path: "/api/demo/authorize", ...posted },
    { method: "POST", path: "/api/demo/logout" },
    { method: "POST", path: "/demo/group", body: { sessionId: "s", group: 0 } },
    { method: "GET", path: "/api/demo/billing?start=0&id=a%2Fb&id=%E4%B8%AD&all=false" },
    { method: "PATCH", path: "/unrelated/settings", body: false },
  ]);
});

test("request errors preserve status and plugin data without confusing ordinary management results", async () => {
  const { request, calls, answer, dispose } = fixture();
  const body = { code: "conflict", message: "Refresh and retry" };
  answer({ status: 409, body });
  await expect(request("/api/demo/save")).rejects.toMatchObject({
    status: 409,
    code: "conflict",
    body,
    message: body.message,
  });
  expect(await request("team/default", { id: 1 })).toEqual({ status: 409, body });
  expect(calls.at(-1)).toEqual({ action: "team/default", args: { id: 1 } });
  const pending = request("/api/demo/status");
  dispose();
  await expect(pending).rejects.toThrow("Extension disposed");
  await expect(request("/api/demo/logout")).rejects.toThrow("Extension disposed");
  expect(calls).toHaveLength(3);
});
