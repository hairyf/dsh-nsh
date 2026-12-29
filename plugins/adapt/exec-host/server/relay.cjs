// SSH argv adapter used by DSH for a workspace which already has an
// authenticated OpenSSH session. Never launch a shell on the local host.
"use strict";
const fs = require("node:fs");
const net = require("node:net");
const path = require("node:path");

async function main(args) {
  const split = args.indexOf("--");
  const alias = args[split + 1];
  if (split < 0 || !/^m[a-f0-9]{64}$/.test(alias)) throw Error();
  const route = JSON.parse(fs.readFileSync(path.join(__dirname, alias + ".json"), "utf8"));
  if (args.slice(0, split).includes("-G")) {
    process.stdout.write(route.destination);
    return;
  }
  if (
    !args.includes("-T") ||
    args.includes("PreferredAuthentications=none") ||
    args.length !== split + 3
  )
    throw Error();
  const command = Buffer.from(args[split + 2]);
  const socket = net.connect({ host: "127.0.0.1", port: route.port, allowHalfOpen: true });
  const shutdown = () => {
    socket.destroy();
    process.exit(255);
  };
  process.once("SIGTERM", shutdown);
  socket.on("connect", () => {
    const header = Buffer.alloc(68);
    header.write(route.ticket, 0, 64, "ascii");
    header.writeUInt32BE(command.length, 64);
    socket.write(header);
    socket.write(command);
    process.stdin.pipe(socket);
  });
  let buffer = Buffer.alloc(0);
  for await (const part of socket) {
    buffer = buffer.length ? Buffer.concat([buffer, part]) : part;
    while (buffer.length >= 5) {
      const op = buffer[0],
        size = buffer.readUInt32BE(1);
      if (size > 1024 * 1024) throw Error();
      if (buffer.length < 5 + size) break;
      const data = buffer.subarray(5, 5 + size);
      buffer = buffer.subarray(5 + size);
      if (op === 6 && size === 4) {
        const code = data.readInt32BE();
        process.exit(code >= 0 && code <= 255 ? code : 255);
      }
      if (op !== 2 && op !== 5) throw Error();
      const out = op === 2 ? process.stdout : process.stderr;
      await new Promise((resolve, reject) =>
        out.write(data, (err) => (err ? reject(err) : resolve())),
      );
    }
  }
  throw Error();
}
main(process.argv.slice(2)).catch(() => {
  process.stderr.write("SSH session unavailable. Reconnect the workspace.\n");
  process.exit(255);
});
