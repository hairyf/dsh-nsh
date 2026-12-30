import { expect, mock, test } from "bun:test";

const cleanups = [];
mock.module("nsh", () => ({
  effect: (fn) => fn(),
  cleanup: (fn) => cleanups.push(fn),
  untracked: (fn) => fn(),
  signal: (value) => Object.assign(() => value, { set: (next) => (value = next) }),
}));
const { supermeshNotifications } = await import("../../notifications");
mock.restore();

test("Supermesh roles default to muted and a late response belongs to its device", async () => {
  let owner = "A";
  const notificationPreferences = {};
  const store = {
    deviceScope: () => owner,
    engineReady: () => true,
    settings: () => ({ notificationsEnabled: true, notificationPreferences }),
    requestAsync: async () => ({ sessions: [{ sessionId: "assigned", role: "worker" }] }),
  };
  try {
    const allow = supermeshNotifications(store);
    expect(allow({ id: "other" })).toBe(true);
    for (const preset of ["reception", "orchestrator", "manager", "worker"])
      expect(allow({ id: "other", preset })).toBe(false);
    await Promise.resolve();
    expect(allow({ id: "assigned" })).toBe(false);
    notificationPreferences.supermesh = true;
    expect(allow({ id: "assigned" })).toBe(true);
    notificationPreferences.supermesh = false;
    const next = supermeshNotifications(store);
    owner = "B";
    await Promise.resolve();
    expect(next({ id: "assigned" })).toBe(true);
  } finally {
    for (const cleanup of cleanups.splice(0)) cleanup();
  }
});
