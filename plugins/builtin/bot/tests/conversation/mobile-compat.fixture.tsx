import { mount, windowSize } from "nsh";
import type { DshStore } from "../../../../../client/shared/app-store";
import { FixtureRoot } from "../fixtures/settings-fixture";

const pixel =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

mount(() => {
  let retry = true;
  let rotate = true;
  let group = true;
  const store = {
    settings: () => ({ lang: "en", shortcuts: {} }),
    async requestAsync(_method: string, { body: { endpoint, payload } }: any) {
      const ok = (value: unknown) => ({ ok: true, value });
      if (endpoint === "notices") return ok({ boot: "mobile", seq: 0, reset: true, notices: [] });
      if (endpoint === "state")
        return ok({
          bots: [{ id: "a", name: "Atlas", sessionId: "s" }],
          rooms: [{ id: "r", name: "Room", admin: "a", members: ["a"] }],
          secretRequests: {
            a: [
              ...(rotate
                ? [{ id: "rotate", name: "KEY", kind: "replace", status: "pending" }]
                : []),
              ...(group
                ? [{ id: "group", name: "GROUP", roomId: "r", kind: "allow", status: "pending" }]
                : []),
            ],
          },
          revision: 1 + Number(!rotate) + Number(!group),
        });
      if (endpoint === "chat")
        return ok({
          sessionId: "s",
          items: [{ kind: "bot", id: "diagram", text: "![Figure](img.png)" }],
        });
      if (endpoint === "markdown-image" && payload.path === "img.png" && payload.sessionId === "s")
        return ok({ mime: "image/png", preview: payload.preview, bytes: pixel });
      if (
        endpoint === "secret-set" &&
        payload.requestId === "rotate" &&
        payload.expectedKind === "replace"
      ) {
        if (retry) {
          retry = false;
          throw Error(payload.value);
        }
        if (payload.value !== "second") return ok(false);
        rotate = false;
        return ok(true);
      }
      if (endpoint === "secret-cancel" && payload.requestId === "group") {
        group = false;
        return ok(true);
      }
      throw Error(endpoint);
    },
  } as unknown as DshStore;
  return (
    <FixtureRoot
      store={store}
      scope="bot-mobile-compat"
      compact={windowSize().width < 640}
      switchMode={() => {}}
    />
  );
});
