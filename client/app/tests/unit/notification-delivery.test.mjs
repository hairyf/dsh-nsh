import { expect, mock, test } from "bun:test";

const checks = [],
  posted = [];
mock.module("nsh", () => ({
  effect() {},
  signal() {},
  untracked(fn) {
    return fn();
  },
  Notifications: {
    permission: () => new Promise((resolve) => checks.push(resolve)),
    show: async ({ title }) => {
      posted.push(title);
      return true;
    },
  },
}));
const { showNotification } = await import("../../utils/session-notifications");
mock.restore();

test("a stale permission lookup cannot suppress a live duplicate or release its reservation", async () => {
  const event = {
    target: { owner: "device", mode: "classic", path: ["chat"] },
    title: "old",
    body: "",
    eventId: "end",
    sessionUpdate: ["chat", 31],
  };
  const next = {
    ...event,
    title: "new",
    target: { owner: "device", mode: "sample", path: ["room", "chat"] },
  };
  let current = true;
  const old = showNotification(event, () => current);
  current = false;
  const fresh = showNotification(next, () => true);
  expect(checks).toHaveLength(2);
  current = true;
  checks[0]("granted");
  expect(await old).toBe(false);
  expect(await showNotification(event, () => true)).toBe(false);
  checks[1]("granted");
  expect(await fresh).toBe(true);
  expect(await showNotification(event, () => true)).toBe(false);
  expect(posted).toEqual(["new"]);
});
