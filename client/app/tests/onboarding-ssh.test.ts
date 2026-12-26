import { expect, open, test, type App } from "nsh/test";

const fixture = "./onboarding-ssh.fixture.tsx";
const address = "id:devices-ssh-address", port = "id:devices-ssh-port", user = "id:devices-ssh-user", name = "id:devices-ssh-name";
const save = "id:mobile-ssh-save", cancel = "id:mobile-ssh-cancel", probe = "id:devices-ssh-probe", host = "id:devices-ssh-host-h1";

async function replace(app: App, field: string, value: string) {
  await app.clear(field);
  await app.type(field, value);
}

test("SSH: narrow first-host form validates before saving and preserves a failed draft", async () => {
  const app = await open(fixture, { platform: "android", width: 320, height: 568, reducedMotion: true });
  await app.waitFor("id:mobile-ssh-form");
  expect(app.shows("id:devices-ssh-card")).toBe(false);
  expect(app.shows("id:devices-ssh-add")).toBe(false);
  expect(app.shows(probe)).toBe(false);
  expect(app.value(port)).toBe("22");
  expect(app.accessibility(save)?.disabled).toBe(true);
  const left = app.layout(address)!, right = app.layout(port)!, button = app.layout(save)!;
  expect(left.x + left.width).toBeLessThanOrEqual(right.x);
  expect(Math.abs(right.x + right.width - button.x - button.width)).toBeLessThanOrEqual(1);
  expect(button.y + button.height).toBeLessThanOrEqual(568);
  await app.type(name, "fail");
  await app.type(address, "bad@host");
  await app.waitFor("text:Enter a host name or IP address");
  await replace(app, address, "192.168.1.10");
  await replace(app, port, "65536");
  await app.waitFor("text:Enter a port from 1 to 65535.");
  expect(app.accessibility(save)?.disabled).toBe(true);
  await replace(app, port, "2222");
  await app.type(user, "-bad");
  await app.waitFor("text:Enter a valid username");
  expect(app.accessibility(save)?.disabled).toBe(true);
  await app.clear(user);
  await app.press(save);
  await app.waitFor("text:Could not save");
  expect(app.value(address)).toBe("192.168.1.10");
  await replace(app, name, "Work");
  await app.press(save);
  await app.waitFor("text:192.168.1.10:2222");
  await app.press("id:devices-ssh-add");
  expect(app.value(address)).toBe("");
  expect(app.value(port)).toBe("22");
  await app.press(cancel);
  await app.waitFor(host);
});

test("SSH: edit, probe, cancel, change endpoint and confirm removal without leaving setup", async () => {
  const app = await open(fixture, { platform: "android", width: 360, height: 800, reducedMotion: true });
  await app.waitFor(address);
  await app.type(address, "work.example.invalid");
  await app.type(user, "alex");
  await app.type(name, "Work");
  await app.press(save);
  await app.waitFor("text:alex@work.example.invalid:22");
  await app.press(host);
  await app.waitFor("text:Fingerprint · fixture-key");
  expect(app.layout(probe)!.width).toBe(app.layout(save)!.width);
  await app.press(probe);
  await app.waitFor("text:DSH detected");
  await replace(app, name, "Desktop");
  await app.press(save);
  await app.waitFor("text:h1 fixture-key true");
  await app.press(host);
  await replace(app, address, "other.example.invalid");
  expect(app.shows("text:Fingerprint · fixture-key")).toBe(false);
  expect(app.accessibility(probe)?.disabled).toBe(true);
  await app.press(cancel);
  await app.waitFor("text:alex@work.example.invalid:22");
  await app.press(host);
  expect(app.value(name)).toBe("Desktop");
  await replace(app, port, "2222");
  await app.press(save);
  await app.waitFor("text:h1 - false");
  await app.press(host);
  await app.press("text:Remove");
  await app.waitFor("text:Confirm removal");
  await app.press("text:Confirm removal");
  await app.waitFor("id:mobile-ssh-form");
  expect(app.value(address)).toBe("");
  expect(app.value(port)).toBe("22");
  expect(app.shows(probe)).toBe(false);
});
