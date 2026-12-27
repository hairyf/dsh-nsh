// Only the child PTY's output goes through this decoder. Its Win32 input and
// focus-reporting requests belong to the inner ConPTY, not the host terminal.
// Remove both set and reset so we never change the host's existing modes.
export function childOutput() {
  const decoder = new TextDecoder();
  let pending = "";
  return (bytes: Uint8Array) => {
    pending += decoder.decode(bytes, { stream: true });
    // cmd.exe OSC titles can contain absolute paths. Buffer incomplete titles
    // and private-mode prefixes: PTY data callbacks can split at any byte.
    // oxlint-disable-next-line no-control-regex -- VT escape sequences require ESC and BEL.
    const safe = pending.replace(/\x1b\][^\x07]*\x07|\x1b\[\?(?:9001|1004)[hl]/g, "");
    let end = safe.indexOf("\x1b]");
    if (end < 0) {
      end = safe.length;
      const esc = safe.lastIndexOf("\x1b");
      if (esc >= 0) {
        const tail = safe.slice(esc);
        if ("\x1b[?9001".startsWith(tail) || "\x1b[?1004".startsWith(tail)) end = esc;
      }
    }
    pending = safe.slice(end);
    return safe.slice(0, end);
  };
}
