import { expect, open, test } from "nsh/test";
import {
  formatIrohId,
  normalizedIrohUrl,
  normalizedRelayUrl,
  normalizedTunnelUrl,
  parsePairLink,
} from "./gateway";

test("devices: relay normalization keeps credentials out of URLs and limits plaintext to LAN hosts", () => {
  expect(normalizedRelayUrl(" wss://Relay.Example:443/site/ ")).toBe("https://relay.example/site");
  expect(normalizedRelayUrl("ws://192.168.1.4:9000/")).toBe("http://192.168.1.4:9000");
  expect(normalizedRelayUrl("http://[::1]:8000")).toBe("http://[::1]:8000");
  for (const invalid of [
    "http://relay.example",
    "http://169.254.0.1",
    "http://192.169.0.1",
    "https://user@relay.example",
    "https://relay.example?token=value",
    "https://relay.example/#",
    "https://relay.example:0",
    "file:///tmp",
  ]) {
    expect(normalizedRelayUrl(invalid)).toBe(null);
  }
});

test("devices: v1 links require a single key, secret and a usable LAN or relay route", () => {
  const prefix = `dnsh://pair?v=1&k=${"A".repeat(43)}&s=AA`;
  const lan = `${prefix}&a=192.168.1.1:4000`;
  expect(parsePairLink(lan)).toEqual({ relay: null });
  expect(parsePairLink(`${prefix}&a=[::1]:4000`)).toEqual({ relay: null });
  expect(parsePairLink(`${prefix}&r=https%3A%2F%2Frelay.example`)).toEqual({
    relay: "https://relay.example",
  });
  for (const invalid of [
    prefix,
    `${prefix}&a=host:0`,
    `${prefix}&a=host:65536`,
    `${lan}&s=BA`,
    `${lan}&token=AA`,
    `${lan}#`,
    lan.replace("v=1", "v=2"),
    lan.replace("s=AA", "s=A"),
    lan.replace("//pair", "//user@pair"),
    `${lan}&r=http://relay.example`,
  ]) {
    expect(parsePairLink(invalid)).toBe(null);
  }
});

test("devices: tunnel and iroh pairing links validate endpoints and format short IDs", () => {
  const id = "0123456789abcdef".repeat(4);
  const iroh = `iroh://${id}`;
  const prefix = `dnsh://pair?v=1&k=${"A".repeat(43)}&s=AA`;
  expect(normalizedIrohUrl(`iroh://${id.toUpperCase()}`)).toBe(iroh);
  expect(normalizedIrohUrl("iroh://short")).toBe(null);
  expect(normalizedTunnelUrl("https://desk.example.com")).toBe("wss://desk.example.com/");
  expect(normalizedTunnelUrl("tcp://desk.example.com:9443")).toBe("tcp://desk.example.com:9443");
  expect(normalizedTunnelUrl(iroh)).toBe(null);
  expect(formatIrohId(iroh)).toBe("01234567…cdef");
  const via = "192.168.1.32:5302,aps1-1.relay.n0.iroh.link.";
  expect(formatIrohId(iroh + "?via=" + via)).toBe("01234567…cdef");
  expect(parsePairLink(prefix + "&t=" + encodeURIComponent(iroh) + "&i=" + via)?.tunnel).toBe(iroh);
  for (const hint of [
    "",
    "127.0.0.1:80",
    "10.0.0.1:0",
    "example.com",
    "evil.relay.n0.iroh.link.",
  ]) {
    expect(parsePairLink(prefix + "&t=" + encodeURIComponent(iroh) + "&i=" + hint)).toBeNull();
  }
  expect(parsePairLink(`${prefix}&t=${encodeURIComponent(iroh)}`)).toEqual({
    relay: null,
    tunnel: iroh,
  });
  expect(parsePairLink(`${prefix}&t=${encodeURIComponent("wss://desk.example.com/")}`)).toEqual({
    relay: null,
    tunnel: "wss://desk.example.com/",
  });
  expect(parsePairLink(`${prefix}&t=${encodeURIComponent("tcp://desk.example.com:9443")}`)).toEqual(
    { relay: null, tunnel: "tcp://desk.example.com:9443" },
  );
  for (const bad of [
    `${prefix}&t=${encodeURIComponent(iroh)}&a=192.168.1.1:4000`,
    `${prefix}&t=${encodeURIComponent("iroh://short")}`,
    `${prefix}&t=${encodeURIComponent(`iroh://${id}/path`)}`,
    `${prefix}&t=${encodeURIComponent("http://desk.example.com/")}`,
  ]) {
    expect(parsePairLink(bad)).toBe(null);
  }
});

test("devices: desktop pairing card switches across LAN, iroh, quick and custom modes", async () => {
  const app = await open("./tunnel-card.fixture.tsx", {
    platform: "windows",
    clock: {},
    width: 1120,
    height: 840,
    reducedMotion: true,
  });
  await app.waitFor("id:devices-pair-method");
  await app.waitFor("id:devices-pair-qr");
  await app.press("id:devices-pair-method >> text:iroh");
  await app.waitFor("text:iroh P2P");
  await app.press("id:devices-tunnel-start");
  await app.waitFor("id:devices-pair-qr");
  expect(app.texts().some((t) => t.includes("iroh · 01234567…cdef"))).toBe(true);
  expect(app.shows("id:devices-tunnel-stop")).toBe(true);
  await app.press("id:devices-pair-method >> text:临时隧道");
  expect(app.shows("id:devices-tunnel-confirm")).toBe(false);
  await app.waitFor("text:Cloudflare Quick Tunnel");
  await app.press("id:devices-tunnel-start");
  await app.waitFor("id:devices-tunnel-iroh");
  expect(app.texts().some((text) => text.includes("429"))).toBe(true);
  expect(app.accessibility("id:devices-tunnel-start")?.disabled).toBe(true);
  await app.press("id:devices-tunnel-iroh");
  await app.waitFor("text:iroh · 01234567…cdef");
  await app.clock!.runFor(3100);
  await app.press("id:devices-pair-method >> text:自定义");
  await app.waitFor("id:devices-tunnel-url");
  expect(app.shows("id:devices-tunnel-origin")).toBe(true);
  await app.type("id:devices-tunnel-url", "https://desk.example.com");
  await app.press("id:devices-tunnel-start");
  await app.waitFor("text:wss://desk.example.com/");
  await app.press("id:devices-pair-method >> text:临时隧道");
  await app.press("id:devices-tunnel-start");
  await app.waitFor("text:wss://quick.example.invalid/");
  await app.press("id:devices-pair-method >> text:局域网");
  await app.waitFor("id:devices-pair-qr");
  expect(app.shows("id:devices-tunnel-stop")).toBe(false);
  await app.press("id:devices-pair-method >> text:iroh");
  await app.waitFor("text:iroh · 01234567…cdef");
  await app.press("id:devices-tunnel-stop");
  await app.waitFor("id:devices-tunnel-confirm");
  await app.press("id:devices-tunnel-confirm");
  await app.waitFor("id:devices-tunnel-start");
  await app.press("id:devices-pair-method >> text:自定义");
  await app.waitFor("text:wss://desk.example.com/");
  await app.press("id:devices-pair-method >> text:临时隧道");
  await app.waitFor("text:wss://quick.example.invalid/");
});

test("devices: mobile management displays iroh and tunnel previews and subtitles", async () => {
  const app = await open("./tunnel-card.fixture.tsx", {
    platform: "android",
    width: 390,
    height: 844,
    reducedMotion: true,
  });
  await app.waitFor("id:mobile-paired-computers");
  expect(app.texts().some((t) => t.includes("已连接 · iroh P2P"))).toBe(true);
  expect(app.texts().some((t) => t.includes("隧道 · desk.example.invalid"))).toBe(true);
  await app.waitFor("id:mobile-scan-submit");
  expect(app.shows("id:mobile-pair-input")).toBe(false);
  await app.press("id:mobile-pair-toggle");
  await app.waitFor("id:mobile-pair-input");
  const irohLink = `dnsh://pair?v=1&k=${"A".repeat(43)}&s=AA&t=${encodeURIComponent(`iroh://${"0123456789abcdef".repeat(4)}`)}`;
  await app.type("id:mobile-pair-input", irohLink);
  await app.waitFor("text:iroh · 01234567…cdef");
});

test("iOS: local network guidance is limited to unreachable LAN routes and keeps pairing secrets private", async () => {
  const iroh = "t=iroh%3A%2F%2F" + "0123456789abcdef".repeat(4);
  const direct = iroh + "&i=10.0.0.1%3A55726%2C192.168.1.6%3A55726";
  for (const [route, failure, expected] of [
    [direct, "gateway/timeout", "本地网络"],
    ["a=192.168.1.6%3A61868", "gateway/tcp-unreachable", "本地网络"],
    [iroh + "&i=aps1-1.relay.n0.iroh.link.", "gateway/tunnel-unreachable", "iroh 配对失败"],
    [direct, "gateway/expired", "配对码已失效"],
    [direct, "gateway/version", "连接协议版本不兼容"],
  ] as const) {
    const app = await open("./tunnel-card.fixture.tsx", {
      platform: "ios",
      width: 393,
      height: 852,
      reducedMotion: true,
      colorScheme: route === direct ? "light" : "dark",
      host: { params: { failure } },
    });
    await app.waitFor("id:mobile-pair-toggle");
    expect(app.texts().join(" ")).toContain("此版本无法在手机上运行 DSH");
    await app.press("id:mobile-pair-toggle");
    const link = "dnsh://pair?v=1&k=" + "A".repeat(43) + "&s=c2FtcGxl&" + route;
    await app.type("id:mobile-pair-input", link);
    await app.press("id:mobile-pair-submit");
    await app.waitUntil(() => app.texts().some((text) => text.includes(expected)));
    const messages = app
      .texts()
      .filter((text) => text !== link)
      .join(" ");
    expect(messages.includes("本地网络")).toBe(expected === "本地网络");
    expect(messages.includes("c2FtcGxl")).toBe(false);
  }
});

test("devices: unavailable pairing card omits disconnected error and retry until start fails", async () => {
  const app = await open("./pair-card.fixture.tsx", {
    platform: "windows",
    width: 1024,
    height: 760,
    reducedMotion: true,
  });
  await app.waitFor("id:finish-discovery");
  await app.press("id:devices-pair-method >> text:iroh");
  await app.press("id:finish-discovery");
  await app.waitFor("id:devices-gateway-unavailable");
  expect(app.shows("id:devices-gateway-start")).toBe(true);
  expect(app.shows("id:devices-retry")).toBe(false);
  expect(
    app.texts().some((t) => t.includes("未连接到配对网关") || t.includes("本机配对网关启动失败")),
  ).toBe(false);
  await app.press("id:devices-gateway-start >> role:button");
  await app.waitFor("text:本机配对网关启动失败。");
  await app.press("id:devices-pair-method >> text:自定义");
  await app.press("id:devices-pair-method >> text:临时隧道");
  await app.press("id:devices-pair-method >> text:局域网");
  expect(app.shows("id:devices-gateway-start")).toBe(true);
  expect(app.shows("id:devices-retry")).toBe(false);
});

test("devices: host editor opens while gateway discovery is pending", async () => {
  const app = await open("./pair-card.fixture.tsx", {
    platform: "windows",
    width: 1024,
    height: 760,
    reducedMotion: true,
  });
  await app.waitFor("id:finish-discovery");
  await app.press("id:devices-ssh-add");
  await app.waitFor("id:devices-ssh-name");
  expect(app.shows("id:devices-gateway-unavailable")).toBe(false);
});
