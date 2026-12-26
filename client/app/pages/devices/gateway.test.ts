import { expect, open, test } from "nsh/test";
import { normalizedRelayUrl, parsePairLink } from "./gateway";

test("devices: relay normalization keeps credentials out of URLs and limits plaintext to LAN hosts", () => {
  expect(normalizedRelayUrl(" wss://Relay.Example:443/site/ ")).toBe("https://relay.example/site");
  expect(normalizedRelayUrl("ws://192.168.1.4:9000/")).toBe("http://192.168.1.4:9000");
  expect(normalizedRelayUrl("http://[::1]:8000")).toBe("http://[::1]:8000");
  for (const invalid of ["http://relay.example", "http://169.254.0.1", "http://192.169.0.1", "https://user@relay.example",
    "https://relay.example?token=value", "https://relay.example/#", "https://relay.example:0", "file:///tmp"]) {
    expect(normalizedRelayUrl(invalid)).toBe(null);
  }
});

test("devices: v1 links require a single key, secret and a usable LAN or relay route", () => {
  const prefix = `dshgo://pair?v=1&k=${"A".repeat(43)}&s=AA`;
  const lan = `${prefix}&a=192.168.1.1:4000`;
  expect(parsePairLink(lan)).toEqual({ relay: null });
  expect(parsePairLink(`${prefix}&a=[::1]:4000`)).toEqual({ relay: null });
  expect(parsePairLink(`${prefix}&r=https%3A%2F%2Frelay.example`)).toEqual({ relay: "https://relay.example" });
  for (const invalid of [prefix, `${prefix}&a=host:0`, `${prefix}&a=host:65536`, `${lan}&s=BA`, `${lan}&token=AA`, `${lan}#`,
    lan.replace("v=1", "v=2"), lan.replace("s=AA", "s=A"), lan.replace("//pair", "//user@pair"), `${lan}&r=http://relay.example`]) {
    expect(parsePairLink(invalid)).toBe(null);
  }
});

test("devices: unavailable pairing card omits disconnected error and retry until start fails", async () => {
  const app = await open("./pair-card.fixture.tsx", { platform: "windows", width: 1024, height: 760, reducedMotion: true });
  await app.waitFor("id:finish-discovery");
  await app.press("id:finish-discovery");
  await app.waitFor("id:devices-gateway-unavailable");
  expect(app.shows("id:devices-gateway-start")).toBe(true);
  expect(app.shows("id:devices-retry")).toBe(false);
  expect(app.texts().some((t) => t.includes("未连接到配对网关") || t.includes("本机配对网关启动失败"))).toBe(false);
  await app.press("id:devices-gateway-start >> role:button");
  await app.waitFor("text:本机配对网关启动失败。");
  expect(app.shows("id:devices-retry")).toBe(false);
});

test("devices: host editor opens while gateway discovery is pending", async () => {
  const app = await open("./pair-card.fixture.tsx", { platform: "windows", width: 1024, height: 760, reducedMotion: true });
  await app.waitFor("id:finish-discovery");
  await app.press("id:devices-add-ssh");
  await app.waitFor("id:devices-ssh-name");
  expect(app.shows("id:devices-gateway-unavailable")).toBe(false);
});
