import { test } from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { parseTargets, waitForBootstrap } from "./local-hosts.mjs";

test("WSL launch errors never reach the binary execution host decoder", async () => {
  const stdout = new PassThrough();
  const reason =
    "无法将磁盘 ext4.vhdx 附加到 WSL2\r\nWsl/Service/CreateInstance/MountVhd/HCS/ERROR_FILE_NOT_FOUND";
  const bytes = Buffer.from(reason, "utf16le");
  assert.equal(bytes.readUInt32BE(), 3764770156);
  const opening = waitForBootstrap(
    { stdout, done: Promise.resolve(), collected: {} },
    { name: "Ubuntu" },
    new AbortController().signal,
  );
  stdout.write(bytes.subarray(0, 3));
  stdout.end(bytes.subarray(3));
  await assert.rejects(opening, { message: "Ubuntu: " + reason });
});

test("the bootstrap acknowledgement leaves the next frame intact", async () => {
  const stdout = new PassThrough();
  const opening = waitForBootstrap({ stdout }, { name: "worker" }, new AbortController().signal);
  stdout.write(Buffer.from([6]));
  await opening;
  const frame = Buffer.from([0, 0, 0, 1, 42]);
  stdout.end(frame);
  assert.deepEqual(stdout.read(), frame);
});

test("Docker inventory uses immutable IDs and disables every non-running state", () => {
  const rows = ["running", "paused", "exited", "restarting"].map((state, index) => JSON.stringify({
    ID: String(index).repeat(64), Names: "demo-" + index, Image: "node:24", State: state,
  }));
  const targets = parseTargets("docker", Buffer.from(rows.join("\r\n")));
  assert.deepEqual(targets.map(row => row.running), [true, false, false, false]);
  assert.equal(targets[0].host.id, "docker:" + "0".repeat(64));
  assert.throws(() => parseTargets("docker", Buffer.from('{"ID":"--help","Names":"fake"}')));
});

test("WSL list preserves spaces and non-ASCII names and excludes Docker Desktop's managed distributions", () => {
  for (const encoding of ["utf16le", "utf8"]) {
    const input = Buffer.from("\uFEFFUbuntu\r\n团队 Linux\r\ndocker-desktop\r\nDocker-Desktop-Data\r\n", encoding);
    assert.deepEqual(parseTargets("wsl", input).map(row => row.host.id), ["wsl:Ubuntu", "wsl:团队 Linux"]);
  }
});
