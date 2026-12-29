import type { Remote } from "./rpc";

/** Only explicit loopback addresses; never scan ports or visit a URL from a reply. */
export function previewTarget(input: string) {
  const value = input.trim();
  const match =
    /^(?:(?:http:\/\/)?(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):)?(\d{1,5})([/?#][^\s\\\p{Cc}]*)?$/iu.exec(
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
    /^(?:https?:\/\/)?(?:[+-]?\d+(?:[/?#]|$)|(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?:[:/?#\\]|$))/i.test(
      text,
    )
  );
}

export function suggestedPreview(messages: readonly { text: string; role: string }[]) {
  for (let i = messages.length - 1; i >= Math.max(0, messages.length - 12); i--) {
    const item = messages[i];
    if (item.role !== "assistant" && item.role !== "tool") continue;
    // Don't interpret the tail of a longer hostname or URL as a new address.
    const text = item.text.length > 6000 ? item.text.slice(-6000).replace(/^\S+/, "") : item.text;
    const links = text.matchAll(
      /(?:^|[\s(（"'“‘：<【[`])(?:[\w.-]+=)?(\*{0,2})((?:http:\/\/)?(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):[^\s<>"'“”‘’（）【】，。！？；、：`]+)/gi,
    );
    for (const [, emphasis, raw] of Array.from(links).reverse()) {
      // Strip prose and Markdown delimiters, keeping balanced brackets in paths.
      let address = raw.replace(/[.,;!]+$/, "");
      if (emphasis && address.endsWith(emphasis)) address = address.slice(0, -emphasis.length);
      for (const [open, close] of [
        ["(", ")"],
        ["[", "]"],
      ]) {
        if (address.endsWith(close) && address.split(close).length > address.split(open).length)
          address = address.slice(0, -1);
      }
      const target = previewTarget(address);
      if (target) return { address, port: target.port };
    }
  }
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
