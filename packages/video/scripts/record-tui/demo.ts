// A loopback-only Messages provider, not an online model. The CLI and DSH
// runtime are unmodified: the latter must actually read the installed manifest.
export const question = "List the CLI aliases.";

export function provider(report: (event: string) => void) {
  const key = crypto.randomUUID();
  let requested = false;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const { pathname } = new URL(request.url);
      if (
        request.method !== "POST" ||
        pathname !== "/v1/messages" ||
        (request.headers.get("x-api-key") !== key &&
          request.headers.get("authorization") !== `Bearer ${key}`)
      ) {
        report("Unexpected local provider request");
        return new Response(null, { status: 403 });
      }
      const { messages, tools, model } = (await request.json()) as {
        messages: { content: unknown }[];
        tools?: { name: string }[];
        model: string;
      };
      const content = JSON.stringify(messages.at(-1)?.content ?? "");
      // DSH can request a session title alongside the interactive turn.
      const title = !tools?.some((tool) => tool.name === "grep");
      const first = !title && !requested;
      if (
        !title &&
        (first
          ? !content.includes(question)
          : !(
              content.includes("tool_result") &&
              content.includes("local-grep") &&
              content.includes("bin/index.js") &&
              content.includes("dnsh") &&
              content.includes("dsh-nsh")
            ))
      ) {
        report("Unexpected provider input");
        return new Response(null, { status: 400 });
      }
      if (first) requested = true;
      report(
        title ? "session title" : first ? question : "grep package.json returned both aliases",
      );
      const body = new ReadableStream({
        async start(controller) {
          function event(type: string, data: object = {}) {
            controller.enqueue(
              new TextEncoder().encode(
                `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`,
              ),
            );
          }
          const id = crypto.randomUUID();
          event("message_start", {
            message: {
              id,
              model,
              type: "message",
              role: "assistant",
              content: [],
              usage: { input_tokens: 0, output_tokens: 0 },
            },
          });
          if (title) {
            event("content_block_start", {
              index: 0,
              content_block: { type: "text", text: "CLI aliases" },
            });
          } else if (first) {
            await Bun.sleep(210);
            event("content_block_start", {
              index: 0,
              content_block: {
                type: "tool_use",
                id: "local-grep",
                name: "grep",
                input: { pattern: ': "bin/index[.]js"', path: "package.json" },
              },
            });
          } else {
            event("content_block_start", { index: 0, content_block: { type: "text", text: "" } });
            for (const text of [
              "Both commands ",
              "open the same ",
              "terminal app:\n\n",
              "- `dnsh`",
              " — short name\n",
              "- `dsh-nsh`",
              " — full name",
            ]) {
              await Bun.sleep(90);
              event("content_block_delta", { index: 0, delta: { type: "text_delta", text } });
            }
          }
          event("content_block_stop", { index: 0 });
          event("message_delta", {
            delta: { stop_reason: first ? "tool_use" : "end_turn" },
            usage: { output_tokens: 0 },
          });
          event("message_stop");
          controller.close();
          if (!title) report(first ? "grep requested" : "stream complete");
        },
      });
      return new Response(body, { headers: { "content-type": "text/event-stream" } });
    },
  });
  return { server, key };
}
