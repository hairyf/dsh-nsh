import { expect, mock, test } from "bun:test";
import type { Remote } from "../../app/features/ssh-workspace/rpc";

mock.module("nsh", () => ({
  batch: (fn: () => void) => fn(),
  signal<T>(value: T) {
    return Object.assign(() => value, {
      set(next: T) {
        value = next;
      },
      update(fn: (current: T) => T) {
        value = fn(value);
      },
    });
  },
}));
const { terminalsFor, releaseTerminals } =
  await import("../../app/features/ssh-workspace/terminal-session");

test("reattaching a tmux session drops queued input and isolates late failures from the old PTY", async () => {
  const name = "019440e88a007ce5a7016376971279de";
  const opens: string[] = [];
  const writes: string[][] = [];
  const closed: string[] = [];
  let reject!: (reason: Error) => void;
  const stale = new Promise<void>((_, fail) => {
    reject = fail;
  });
  const remote = {
    closed: () => false,
    tmux: true,
    async call(op: string, p: { tmux: string; id: string; data: string }) {
      if (op === "termOpen") return { id: "pty-" + opens.push(p.tmux), tmux: name };
      if (op === "termRead") return { data: "", running: true };
      if (op === "termClose") closed.push(p.id);
      if (op === "termWrite") {
        writes.push([p.id, p.data]);
        if (p.id === "pty-1") await stale;
      }
    },
  } as unknown as Remote;
  const group = terminalsFor(remote)!;
  try {
    group.spawn("Terminal", "new");
    const tab = group.tabs()[0];
    await tab.open();
    const pending = tab.send("first");
    await tab.send("queued");
    tab.running.set(false);
    await tab.open();
    await tab.send("new input");
    reject(Error("stale write"));
    await pending;
    group.spawn("Terminal", name);
    expect(group.tabs()).toHaveLength(1);
    expect(tab.error()).toBe("");
    expect(opens).toEqual(["new", name]);
    expect(writes).toEqual([
      ["pty-1", "first"],
      ["pty-2", "new input"],
    ]);
    group.spawn("Terminal", "a".repeat(32));
    const wrong = group.tabs()[1];
    await wrong.open();
    expect(wrong.running()).toBe(false);
    expect(wrong.error()).toBe("tmux/session-mismatch");
    expect(closed).toEqual(["pty-1", "pty-3"]);
  } finally {
    releaseTerminals(remote);
  }
});
