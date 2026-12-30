import { expect, test } from "bun:test";
import { lanEndpoint, matchesEndpoint, parseDirectAddress } from "../../app/pages/devices/lan";

test("LAN addresses preserve explicit ports and match only the selected endpoint", () => {
  expect(parseDirectAddress("http://Box.local:80/")).toEqual({ host: "box.local", port: 80 });
  expect(parseDirectAddress("[::1]:4000")).toEqual({ host: "::1", port: 4000 });
  expect(lanEndpoint("::1", 4000)).toBe("[::1]:4000");
  expect(matchesEndpoint("Box.local:4820", "box.local:4820")).toBe(true);
  expect(matchesEndpoint("box.local:4821", "box.local:4820")).toBe(false);
  expect(matchesEndpoint("box.local.evil:4820", "box.local:4820")).toBe(false);
});

test("reject invalid addresses, credentials and pairing secrets before saving", () => {
  for (const invalid of [
    "host:0",
    "host:65536",
    "host..local",
    "999.1.1.1",
    "[garbage]",
    "http://me@box",
    "https://box/path",
    "http://host?s=secret",
    "dnsh://pair?v=1",
  ]) {
    expect(parseDirectAddress(invalid)).toBeNull();
  }
});
