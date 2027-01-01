import { mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Backend } from "dsh-native";
import { createDshStore } from "../../shared/app-store";
import { extensionAPI } from "../../inject/extension-host";
import { startBuiltins } from "../../inject/builtins";
import { Slot } from "../../inject/slots";
import type { ModelDirectory } from "@dsh-nsh/extensions";

mount(() => {
  const id = "org.example.workflow";
  const initial = JSON.parse(new Backend().bootstrapJson());
  initial.settings.lang = "en";
  initial.runtime.connected = true;
  initial.runtime.dshPid = 3;
  initial.sessions = [];
  initial.models = ["first", "second"].map((model) => ({
    id: model,
    provider: "demo",
    label: model,
    efforts: [],
  }));
  initial.settings.defaultModel = "demo/first";
  const log = signal<string[]>([]);
  const record = (entry: string) => log.update((all) => [...all, entry]);
  const ok = (value: unknown) => JSON.stringify({ ok: true, value });
  let choice = "first";
  let retry = true;
  let serial = 0;
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(initial),
    dispatch(action, payload) {
      const params = JSON.parse(payload);
      switch (action) {
        case "settings/update":
          return ok({ ...initial.settings, ...params });
        case "catalog/read":
          return ok({ models: initial.models, skills: [], presets: [], errors: [] });
        case "sessions/selectModel":
          choice = params.model;
          return ok({ provider: "demo", model: choice });
        case "sessions/create":
          record("created");
          return ok({ id: "s", title: "Demo", backend: "dsh", model: choice });
        case "sessions/requestId":
          return ok("req" + ++serial);
        case "sessions/prompt":
          record([params.mode, params.requestId, params.text].join("/"));
          if (retry) {
            retry = false;
            return JSON.stringify({ ok: false, error: "session/outcome-unknown:timeout" });
          }
          return ok({ ...store.transcript(), sessionId: params.sessionId });
        case "sessions/get":
          return ok({ ...store.transcript(), model: choice, sessionId: params.sessionId });
        default:
          return ok(null);
      }
    },
    startRuntime: () => "",
    runtimeSnapshot: () => "",
    startServer: () => "",
    pollEventsJson: () => "[]",
    version: () => "",
    profile: () => "test",
    defaultHome: () => "",
    serverUrl: () => "",
    port: () => 0,
  });
  const m = store.management;
  const grant = (revoked: boolean) =>
    m.localExtensions.grants.set({
      [id]: { package: "example", root: "root", certified: false, revoked },
    });
  const enable = (enabled: boolean) =>
    m.bundles.set([
      {
        name: "example",
        installed: true,
        enabled,
        official: false,
        optional: true,
        removable: true,
        rows: [],
        availability: "installation",
        dshNsh: { id, root: "root" },
      },
    ]);
  grant(false);
  enable(true);
  m.pluginDiscovery.set("ready");
  startBuiltins(store, [
    {
      metadata: { id: "helper", order: 1, packages: [] },
      policy: "required",
      inject: {},
      apply(ctx) {
        ctx.provide("example.prefix", "builtin");
        ctx.on("message/sent", () => {
          throw Error("observer unavailable");
        });
      },
    },
  ]);
  let previous: ModelDirectory | undefined;
  extensionAPI(store).onEnabled(id, (ctx) => {
    ctx.inject(["slots", "modelDirectories", "example.prefix"], (scope) => {
      scope.on("message/before-send", (message) => {
        if (message.text === "cancel") return false;
        if (message.text === "error") throw Error("rejected");
        if (message.text === "hello" && !scope.store.sendPrompt("nested")) record("nested-blocked");
        record("prepared");
        return { text: scope["example.prefix"] + "-" + message.text, mode: "queue" };
      });
      scope.on("message/sent", (message) =>
        record("ack/" + message.sessionId + "/" + message.requestId),
      );
      scope.on("session/changed", (session) => record("session/" + session));
      scope.on("model/changed", (selection) => record("model/" + selection.model));
      scope.on("dispose", () => queueMicrotask(() => record("disposed")));
      scope.slots.register({ name: "shell.bottom" }, () => (
        <Button
          testID="select"
          onPress={async () => {
            const dir = scope.modelDirectories.directoryFor(store.activeSessionId());
            previous = dir;
            dir.store.subscribe(() => record("snapshot/" + dir.store.getSnapshot().current?.model));
            await dir.load();
            await scope.modelDirectories.refreshCatalog();
            const result = await dir.select({ provider: "demo", model: "second" });
            record("selected/" + result.ok);
          }}
        >
          <Text>Select</Text>
        </Button>
      ));
    });
  });
  const send = (text: string) => {
    store.draft.set(text);
    store.sendPrompt();
  };
  return (
    <View>
      <Slot name="shell.bottom" store={store} />
      <Button testID="cancel" onPress={() => send("cancel")}>
        <Text>Cancel</Text>
      </Button>
      <Button testID="fail" onPress={() => send("error")}>
        <Text>Fail</Text>
      </Button>
      <Button testID="send" onPress={() => send("hello")}>
        <Text>Send</Text>
      </Button>
      <Button
        testID="revoke"
        onPress={() => {
          grant(true);
          send("after");
        }}
      >
        <Text>Revoke</Text>
      </Button>
      <Button testID="enable" onPress={() => grant(false)}>
        <Text>Enable</Text>
      </Button>
      <Button testID="disable" onPress={() => enable(false)}>
        <Text>Disable</Text>
      </Button>
      <Button
        testID="stale"
        onPress={async () => {
          const result = await previous?.select({ provider: "demo", model: "first" });
          record("stale/" + result?.ok);
        }}
      >
        <Text>Stale</Text>
      </Button>
      <Text>{"draft/" + store.draft()}</Text>
      <Text>{"log/" + log().join("|")}</Text>
      <Text>{store.notice()?.detail}</Text>
    </View>
  );
});
