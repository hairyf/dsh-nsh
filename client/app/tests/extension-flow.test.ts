import { expect, open, test } from "nsh/test";

test("authorized hooks share the real prompt and model paths and stop immediately on revoke", async () => {
  const app = await open("./extension-flow.fixture.tsx", {
    platform: "windows",
    width: 1100,
    height: 800,
  });
  const log = () => app.texts().find((text) => text.startsWith("log/")) ?? "";
  await app.waitFor("id:select");
  await app.press("id:cancel");
  await app.waitFor("text:draft/cancel");
  await app.press("id:fail");
  await app.waitFor("text:draft/error");
  expect(log()).toBe("log/");
  await app.press("id:send");
  await app.waitUntil(() => log().includes("queue/req1/builtin-hello"));
  expect(app.shows("text:draft/hello")).toBe(true);
  await app.press("id:send");
  await app.waitUntil(() => log().includes("ack/s/req1"));
  expect(log().match(/prepared/g)).toHaveLength(1);
  expect(log().match(/nested-blocked/g)).toHaveLength(1);
  expect(log().match(/queue\/req1\/builtin-hello/g)).toHaveLength(2);
  expect(log()).toContain("session/s");
  await app.waitFor("text:draft/");
  await app.press("id:select");
  await app.waitUntil(() => log().includes("selected/true") && log().includes("snapshot/second"));
  expect(log()).toContain("model/second");
  await app.press("id:revoke");
  await app.waitUntil(() => !app.shows("id:select") && log().includes("disposed"));
  expect(log()).toContain("steer/req2/after");
  expect(log()).not.toContain("ack/s/req2");
  await app.press("id:enable");
  await app.waitFor("id:select");
  await app.press("id:stale");
  await app.waitUntil(() => log().includes("stale/false"));
  await app.press("id:send");
  await app.waitUntil(() => log().includes("ack/s/req3"));
  expect(log().match(/prepared/g)).toHaveLength(2);
  await app.press("id:disable");
  await app.waitFor("id:select", { state: "gone" });
  expect(log().match(/disposed/g)).toHaveLength(2);
});
