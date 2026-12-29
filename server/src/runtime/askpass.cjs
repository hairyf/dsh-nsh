// OpenSSH invokes the managed Node executable with a single prompt argument.
// This preload is scoped to the short-lived SSH login, never the DSH engine.
"use strict";
const net = require("node:net");
const fs = require("node:fs");
const env = process.env;
if (require.main !== module) {
  const prompt = process.argv[1] || "";
  const expected = env.NSH_ASKPASS_PROMPT;
  if (!expected || !(prompt === expected || prompt.endsWith("/" + expected) || prompt.endsWith("\\" + expected))) {
    process.exit(1);
  }
  // A preload must finish synchronously, or Node will try to open the
  // prompt as its entry script before the socket has answered.
  delete env.NODE_OPTIONS;
  const result = require("node:child_process").spawnSync(process.execPath, [__filename], {
    stdio: ["ignore", "inherit", "ignore"], windowsHide: true, timeout: 6500,
  });
  process.exit(result.status === 0 ? 0 : 1);
}
const socket = net.connect({host:"127.0.0.1", port:Number(env.NSH_ASKPASS_PORT)});
socket.setTimeout(5000, () => process.exit(1));
socket.on("error", () => process.exit(1));
socket.on("connect", () => socket.write(env.NSH_ASKPASS_TICKET));
let received = false;
socket.on("data", bytes => {
  fs.writeSync(1, bytes);
  bytes.fill(0);
  received = true;
});
socket.on("end", () => process.exit(received ? 0 : 1));
