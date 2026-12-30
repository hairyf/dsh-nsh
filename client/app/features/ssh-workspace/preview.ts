import type { Remote } from "./rpc";

/** Only explicit loopback addresses; never scan ports or visit a URL from a reply. */
export function previewTarget(input: string) {
  const value = input.trim();
  const match =
    /^(?:http:\/\/)?(?:localhost:|127\.0\.0\.1:|0\.0\.0\.0:|\[::1\]:)?(\d{1,5})([/?#][^\s\\]*)?$/i.exec(
      value,
    );
  if (!match) return null;
  const port = Number(match[1]);
  if (port < 1 || port > 65535) return null;
  const rest = match[2] || "/";
  const family = /^(?:http:\/\/)?\[::1\]:/i.test(value)
    ? (6 as const)
    : /^(?:http:\/\/)?(?:127\.0\.0\.1|0\.0\.0\.0):/i.test(value)
      ? (4 as const)
      : undefined;
  return { port, ...(family ? { family } : {}), suffix: rest.startsWith("/") ? rest : "/" + rest };
}

// Malformed ports should stay in the SSH UI. In particular, never pass a
// mistyped server port or loopback path to the browser's search engine.
export function invalidPreviewPort(input: string) {
  const text = input.trim();
  return (
    !previewTarget(text) &&
    /^(?:[+-]?\d+(?:[/?#].*)?|(?:http:\/\/)?(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):.*)$/i.test(
      text,
    )
  );
}

export interface SuggestedPreview {
  port: string;
  target: string;
}

export function suggestedPreview(
  messages: readonly { text: string; role: string }[],
): SuggestedPreview | null {
  for (let i = messages.length - 1; i >= Math.max(0, messages.length - 12); i--) {
    const item = messages[i];
    if (item.role !== "assistant" && item.role !== "tool") continue;
    const ports = Array.from(
      item.text
        .slice(-6000)
        .matchAll(
          /(?:^|[\s(（"'=：<[`])(?:http:\/\/)?(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):(\d{1,5})(?![\w@:-]|\.\w)/gi,
        ),
    );
    for (const match of ports.reverse()) {
      const parsed = previewTarget(`${match[1]}:${match[2]}`);
      if (!parsed) continue;
      const target =
        parsed.family === 6
          ? `[::1]:${parsed.port}`
          : parsed.family === 4
            ? `127.0.0.1:${parsed.port}`
            : String(parsed.port);
      return { port: String(parsed.port), target };
    }
  }
  return null;
}

export function suggestedPort(messages: readonly { text: string; role: string }[]) {
  return suggestedPreview(messages)?.port ?? "";
}

interface Lease {
  family?: 4 | 6;
  remote: Remote;
  id: string;
  port: number;
  localPort: number;
}

function release(lease?: Lease) {
  if (lease && !lease.remote.closed()) {
    void lease.remote.call("unforward", { id: lease.id }).catch(() => {});
  }
}

export function createPreview(current: () => Remote | undefined) {
  let lease: Lease | undefined;
  let revision = 0;
  function close() {
    ++revision;
    release(lease);
    lease = undefined;
  }
  async function open(target: { port: number; suffix: string; family?: 4 | 6 }) {
    const generation = ++revision;
    const remote = current();
    if (!remote || remote.closed()) throw Error("ssh/disconnected");
    if (
      !lease ||
      lease.remote !== remote ||
      lease.port !== target.port ||
      lease.family !== target.family
    ) {
      const info = await remote.call("forward", { port: target.port, family: target.family });
      const next = { ...info, remote, port: target.port, family: target.family };
      if (generation !== revision || remote !== current() || remote.closed()) {
        release(next);
        return null;
      }
      release(lease);
      lease = next;
    }
    return { port: lease.port, url: "http://127.0.0.1:" + lease.localPort + target.suffix };
  }
  return { open, close };
}
