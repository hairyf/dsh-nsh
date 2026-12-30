import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTargets } from "./local-hosts.mjs";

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
