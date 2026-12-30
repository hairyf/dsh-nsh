// OpenSSH wrapper for password-authenticated execution hosts.
// Reads the loopback askpass route for this session (never a password on disk)
// and spawns real OpenSSH with SSH_ASKPASS configured.
"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");

const args = process.argv.slice(2);
const split = args.indexOf("--");
const alias = args[split + 1];
if (split < 0 || !/^m[a-f0-9]{64}$/.test(alias)) {
  process.stderr.write("SSH session unavailable. Reconnect the workspace.\n");
  process.exit(255);
}

let route;
try {
  route = JSON.parse(fs.readFileSync(path.join(__dirname, alias + ".json"), "utf8"));
} catch {
  process.stderr.write("SSH session unavailable. Reconnect the workspace.\n");
  process.exit(255);
}

if (args.slice(0, split).includes("-G")) {
  process.stdout.write(route.destination);
  process.exit(0);
}

// OpenSSH honors the first occurrence of each -o option. Prepend password
// auth options so dsh-exec-host-ssh's default BatchMode=yes yields to askpass.
const sshArgs = [
  "-o",
  "BatchMode=no",
  "-o",
  "PreferredAuthentications=password",
  "-o",
  "PasswordAuthentication=yes",
  "-o",
  "NumberOfPasswordPrompts=1",
  "-o",
  "PubkeyAuthentication=no",
  "-o",
  "KbdInteractiveAuthentication=no",
  "-o",
  "IdentityAgent=none",
];
if (process.platform !== "win32" && route.controlPath) {
  sshArgs.push(
    "-o",
    "ControlMaster=auto",
    "-o",
    "ControlPath=" + route.controlPath,
    "-o",
    "ControlPersist=300",
  );
}
if (route.configFile) {
  sshArgs.push("-F", route.configFile);
}
// Forward remaining flags from DSH, replacing the synthetic alias with the real host target.
const before = [];
for (let i = 0; i < split; i++) {
  if (args[i] === "-F" && i + 1 < split) {
    i++;
    continue;
  }
  before.push(args[i]);
}
sshArgs.push(...before, "--", route.address, ...args.slice(split + 2));

const child = spawn("ssh", sshArgs, {
  stdio: "inherit",
  env: {
    ...process.env,
    SSH_ASKPASS: process.execPath,
    SSH_ASKPASS_REQUIRE: "force",
    DISPLAY: "nsh:0",
    LC_ALL: "C",
    NODE_OPTIONS: `--require="${route.askpassScript}"`,
    NSH_ASKPASS_PROMPT: route.prompt,
    NSH_ASKPASS_PORT: String(route.port),
    NSH_ASKPASS_TICKET: route.ticket,
  },
});
child.on("error", () => process.exit(255));
child.on("exit", (code, sig) => process.exit(code !== null ? code : sig ? 128 : 255));
