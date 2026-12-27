import { expect, open, test, type App } from "nsh/test";

const fixture = "./repository.fixture.tsx";
const trigger = "id:supermesh-choose-directory";
const clear = "id:supermesh-clear-directory";
const submit = "id:supermesh-add-repo";
const picker = "id:supermesh-repo-picker";
const remote = "label:Git remote URL";
const name = "label:Workspace name";
const directory = "/srv/repos/My Repo";

async function selectFolder(app: App) {
  await app.press(trigger);
  await app.waitFor("text:Remote repo");
  expect(app.shows("text:SSH workspace")).toBe(false);
  await app.press(`${picker}-toggle-0`);
  await app.press(`${picker}-choose`);
  await app.waitFor("label:/My Repo$/");
  expect(app.layout(trigger)?.clipped).toBe(false);
  expect(app.layout(clear)?.clipped).toBe(false);
}

async function add(app: App) {
  await app.press(submit);
  await app.waitFor("id:result");
  return JSON.parse(app.texts("id:result")[0]);
}

test("Supermesh: choose a host Git repository, reopen and cancel without losing the selection", async () => {
  const app = await open(fixture, { platform: "windows", width: 390, height: 840, colorScheme: "dark", reducedMotion: true });
  await app.waitFor(trigger);
  expect(app.accessibility(submit)?.disabled).toBe(true);
  await selectFolder(app);
  expect(app.value(name)).toBe("My Repo");
  await app.press(trigger);
  await app.press(`${picker}-cancel`);
  await app.waitFor(clear);
  expect(app.value(name)).toBe("My Repo");
  expect(await add(app)).toEqual({ sourceKind: "local", directory, name: "My Repo" });
});

for (const useDefault of [false, true]) {
  test(`Supermesh: clone with ${useDefault ? "default" : "explicit"} destination`, async () => {
    const app = await open(fixture, { platform: "windows", width: 1024, height: 820, colorScheme: "light", reducedMotion: true });
    const remoteUrl = useDefault ? "git@github.com:owner/sample.git" : "https://github.com/owner/sample.git";
    await app.type(remote, remoteUrl);
    await selectFolder(app);
    expect(app.value(name)).toBe("github/sample");
    if (useDefault) await app.press(clear);
    expect(await add(app)).toEqual({ sourceKind: "clone", remoteUrl, name: "github/sample", ...(useDefault ? {} : { directory }) });
  });
}

test("Supermesh: switching devices invalidates an existing folder and its open picker", async () => {
  const app = await open(fixture, { platform: "windows", width: 900, height: 820, reducedMotion: true });
  await selectFolder(app);
  await app.press(trigger);
  await app.waitFor(`${picker}-cancel`);
  await app.keyboard.press("mod+shift+i");
  await app.waitFor(`${picker}-cancel`, { state: "gone" });
  expect(app.shows(clear)).toBe(false);
  expect(app.accessibility(submit)?.disabled).toBe(true);
});
