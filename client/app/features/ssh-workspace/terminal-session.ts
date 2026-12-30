import { batch, signal } from "nsh";
import type { TerminalRef } from "nsh/base";
import type { Remote } from "./rpc";

// A workspace can be rebuilt when a draft becomes a session. The remote
// connection owns its PTYs, and a remounted screen resumes the same shell.
const terminals = new WeakMap<Remote, ReturnType<typeof createTerminals>>();

// The server generates UUIDv7 session names. Show the same local creation
// time and short identifier in the tab and the reconnect menu.
export function tmuxLabel(name: string) {
  if (name === "new") return "tmux";
  const date = new Date(parseInt(name.slice(0, 12), 16));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `tmux · ${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())} · ${name.slice(-4)}`;
}

export function terminalsFor(remote: Remote | undefined) {
  if (!remote || remote.closed()) return;
  let group = terminals.get(remote);
  if (!group) {
    group = createTerminals(remote);
    terminals.set(remote, group);
  }
  return group;
}

export function releaseTerminals(remote: Remote) {
  const group = terminals.get(remote);
  if (!group) return;
  terminals.delete(remote);
  // Closing the transport hangs up all its PTYs in a single operation.
  for (const tab of group.tabs()) tab.dispose();
  group.tabs.set([]);
}

function createTerminals(remote: Remote) {
  const tabs = signal<SshTerminalSession[]>([]);
  const selected = signal<string | null>(null);
  let sequence = 0;
  function spawn(label: string, tmux?: string) {
    if (remote.closed() || (tmux && !remote.tmux)) return;
    if (tmux && tmux !== "new") {
      const existing = tabs().find((tab) => tab.tmux() === tmux);
      if (existing) {
        selected.set(existing.id);
        void existing.open();
        return;
      }
    }
    const n = ++sequence;
    const session = createSession(remote, "ssh-" + n, label + " " + n, tmux);
    batch(() => {
      tabs.update((list) => [...list, session]);
      selected.set(session.id);
    });
  }
  function close(id: string) {
    const tab = tabs().find((item) => item.id === id);
    if (!tab) return;
    tab.dispose(true);
    tabs.update((list) => list.filter((item) => item !== tab));
  }
  return { tabs, selected, spawn, close };
}

export type SshTerminalSession = ReturnType<typeof createSession>;

function createSession(remote: Remote, tabId: string, shell: string, target?: string) {
  const tmux = signal(target);
  const title = signal("");
  const error = signal("");
  const running = signal(false);
  const busy = signal(false);
  const exited = signal<{ code: number | null } | undefined>(undefined);
  let screen: TerminalRef | undefined;
  let foreground: (() => boolean) | undefined;
  let history = "";
  let id = "",
    alive = true,
    reading = false,
    writing = "",
    pending = "";
  let cols = 90,
    rows = 22,
    attempted = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let idle = 0;
  function attach(ref: TerminalRef, active: () => boolean) {
    screen = ref;
    foreground = active;
    if (history) ref.write(history);
    return () => {
      if (screen !== ref) return;
      screen = undefined;
      foreground = undefined;
    };
  }

  function fail(e: unknown) {
    if (alive) error.set(e instanceof Error ? e.message : String(e));
  }
  function schedule(delay: number) {
    if (!alive || !running() || remote.closed()) return;
    clearTimeout(timer);
    timer = setTimeout(() => void read(), delay);
  }
  async function read() {
    if (!alive || !id || reading || !running() || remote.closed()) return;
    reading = true;
    try {
      const chunk = await remote.call("termRead", { id });
      if (!alive) return;
      if (chunk.data) {
        // Keep a bounded tail of terminal output in memory for remounts.
        history = (history + chunk.data).slice(-128 * 1024);
        screen?.write(chunk.data);
      }
      if (!chunk.running) {
        running.set(false);
        exited.set({ code: chunk.exitCode });
        return;
      }
      idle = chunk.data || writing ? 0 : Math.min(8, idle + 1);
      schedule(foreground?.() ? 24 + idle * 40 : 800);
    } catch (e) {
      running.set(false);
      fail(e);
    } finally {
      reading = false;
    }
  }
  // Serialize input, including paste, so concurrent native promises cannot
  // reorder keystrokes. A failed write never gets replayed on a new shell.
  async function send(data: string) {
    if (!alive || !running() || !id || remote.closed()) return;
    pending += data;
    const key = id;
    if (writing === key) return;
    writing = key;
    try {
      while (pending && alive && running() && id === key) {
        let end = Math.min(pending.length, 8192);
        if (end < pending.length && /[\uD800-\uDBFF]/.test(pending[end - 1])) end--;
        const next = pending.slice(0, end);
        pending = pending.slice(end);
        await remote.call("termWrite", { id: key, data: next });
        if (id !== key) return;
        idle = 0;
        schedule(0);
      }
    } catch (e) {
      if (id !== key) return;
      pending = "";
      fail(e);
    } finally {
      if (writing === key) writing = "";
    }
  }
  const release = async (key: string) => {
    if (key && !remote.closed()) await remote.call("termClose", { id: key }).catch(() => {});
  };
  async function open() {
    if (!alive || busy() || running() || remote.closed()) return;
    attempted = true;
    busy.set(true);
    error.set("");
    exited.set(undefined);
    pending = "";
    try {
      const old = id;
      id = "";
      await release(old);
      if (!alive) return;
      const size = { cols, rows };
      const session = tmux();
      const next = await remote.call("termOpen", session ? { ...size, tmux: session } : size);
      if (!alive) return void release(next.id);
      if (session) {
        if (
          !next.tmux ||
          !/^[0-9a-f]{32}$/i.test(next.tmux) ||
          (session !== "new" && next.tmux !== session)
        ) {
          void release(next.id);
          throw new Error("tmux/session-mismatch");
        }
        // After the first creation even a manual retry must only reattach.
        tmux.set(next.tmux);
      }
      id = next.id;
      history = "";
      title.set("");
      screen?.reset();
      running.set(true);
      if (size.cols !== cols || size.rows !== rows) resizeRemote();
      schedule(0);
    } catch (e) {
      fail(e);
    } finally {
      if (alive) busy.set(false);
    }
  }
  // A drag can produce hundreds of sizes over a high-latency connection.
  // Only queue the latest size behind the one already on the wire.
  let resizing = false;
  async function resizeRemote() {
    if (resizing) return;
    resizing = true;
    try {
      while (alive && id && running() && !remote.closed()) {
        const size = { id, rows, cols };
        await remote.call("termResize", size);
        if (size.id === id && size.rows === rows && size.cols === cols) return;
      }
    } catch (e) {
      fail(e);
    } finally {
      resizing = false;
    }
  }
  function resize(size: { cols: number; rows: number }) {
    if (!size.cols || !size.rows || !alive) return;
    if (attempted && cols === size.cols && rows === size.rows) return;
    cols = Math.min(1000, size.cols);
    rows = Math.min(1000, size.rows);
    if (!attempted) void open();
    else resizeRemote();
  }
  function dispose(closePty = false) {
    alive = false;
    clearTimeout(timer);
    history = pending = "";
    screen = undefined;
    foreground = undefined;
    if (closePty) void release(id);
  }
  return {
    id: tabId,
    shell,
    tmux,
    get title() {
      const name = tmux();
      return name ? tmuxLabel(name) : title();
    },
    setTitle: title.set,
    remote,
    error,
    running,
    busy,
    exited,
    attach,
    resize,
    open,
    send,
    dispose,
  };
}
