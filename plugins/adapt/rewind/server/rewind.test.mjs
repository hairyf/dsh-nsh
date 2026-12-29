import { expect, mock, test } from "bun:test";

mock.module("@deepseek-ai/dsh-llm", () => ({ createUserMessage: (message) => message }));
const { apply } = await import("./rewind.mjs");

test("a cold preview resumes the original session and a stale commit cannot reopen it", async () => {
  const routes = new Map();
  const agents = new Map();
  const session = {
    header: {},
    seq: 6,
    surface: { nodes: [3, 4] },
    async readEvents() {
      return [
        {
          type: "user/message",
          data: {
            id: "prompt",
            source: { kind: "user" },
            content: [{ type: "text", text: "original" }],
          },
        },
      ];
    },
  };
  apply({
    agents,
    sessionController: {
      async resolveAgent(id) {
        if (id !== "original") return { error: { code: "session/not-found" } };
        const agent = { session };
        agents.set(id, agent);
        return { agent };
      },
    },
    connection: { fetch: { register: (route) => routes.set(route.path, route.fetch) } },
    workingDirectory: { get: () => "/project" },
    effect: (setup) => setup(),
    inject() {},
    on() {},
  });
  async function post(operation, sessionId, headSeq) {
    const path = "/api/nsh-rewind/" + operation;
    const reply = await routes.get(path)(
      new Request("http://localhost" + path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sessionId, seq: 3, headSeq }),
      }),
    );
    return reply.json();
  }
  expect((await post("preview", "missing")).error.code).toBe("session-not-found");
  const { value } = await post("preview", "original");
  expect(value.withdraw.text).toBe("original");
  expect(value.headSeq).toBe(5);
  agents.clear();
  expect((await post("commit", "original", value.headSeq)).error.code).toBe("session-not-found");
  expect(agents.size).toBe(0);
});
