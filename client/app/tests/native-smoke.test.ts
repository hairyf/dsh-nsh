import { expect, open, test } from "nsh/test";

test("the composer enables Send only while a draft has content", async () => {
  const app = await open("./device-restore.fixture.tsx", {
    storage: {
      "fixture.preview": "1",
      "mobile.connection.v1": JSON.stringify({ mode: { kind: "remote", computerId: "saved" } }),
    },
  });
  const input = "id:app-composer-input";
  const send = "id:app-composer-send";
  await app.waitFor(input);
  expect(app.enabled(send)).toBe(false);
  await app.type(input, "unsent draft");
  await app.waitUntil(() => app.enabled(send));
  expect(app.value(input)).toBe("unsent draft");
  await app.clear(input);
  await app.waitUntil(() => !app.enabled(send));
  expect(app.value(input)).toBe("");
});
