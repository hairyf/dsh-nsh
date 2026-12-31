import { mount, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import type { DshStore } from "../../shared/app-store";
import { extensionAPI } from "../../inject/extension-host";
import { startBuiltins } from "../../inject/builtins";
import { builtinPolicy } from "../../inject/builtin-policy";
import { Slot } from "../../inject/slots";

mount(() => {
  const device = signal("A");
  const pid = signal(1);
  const enabled = signal(false);
  const component = signal(false);
  const revoked = signal(false);
  const error = signal("");
  const controls = builtinPolicy(error.set);
  const answer = signal("");
  const id = "org.example.client";
  let resolve: (result: string) => void;
  const store = {
    deviceScope: device,
    activeSessionId: () => null,
    runtime: () => ({ dshPid: pid() }),
    engineReady: () => true,
    showNotice: (_: string, detail: string) => error.set(detail),
    requestAsync: async (method: string) => {
      if (method === "providers/list")
        return {
          providers: [
            {
              id: "google",
              enabled: true,
              hasApiKey: true,
              apiKeyEnv: "PRIVATE",
              headers: { internal: "private" },
              models: [{ id: "custom", enabled: true }],
            },
          ],
        };
      if (method === "providers/oauthList") return { providers: [] };
      return new Promise<string>((done) => {
        resolve = done;
      });
    },
    management: {
      builtins: controls,
      pluginDiscovery: () => "ready",
      localExtensions: {
        grants: () => ({ [id]: { package: "client", root: "key", revoked: revoked() } }),
      },
      bundles: () => [
        { name: "client", installed: true, enabled: true, dshNsh: { id, root: "key" } },
        {
          name: "voice",
          installed: true,
          enabled: enabled(),
          rows: [
            { rowId: "input", entryId: "input" },
            { rowId: "output", entryId: "output" },
          ],
        },
      ],
      plugins: () => [
        { entryId: "input", enabled: true, fiberPhase: "active" },
        { entryId: "output", enabled: component(), fiberPhase: "active" },
      ],
    },
  } as unknown as DshStore;
  const api = extensionAPI(store);
  api.onEnabled(id, (ctx) => {
    ctx.provide("org.example.owner", device());
    ctx.inject(["providers"], (child) => {
      child.slots.register({ name: "conversation.input.right", id: "providers" }, () => (
        <Button
          testID="providers"
          onPress={async () => {
            const list = await child.providers.list({ capability: "realtime", enabled: true });
            const google = list.find((item) => item.id === "google");
            const models = await child.providers.models({
              provider: "google",
              capability: "chat",
              enabled: true,
            });
            if (!google || "apiKeyEnv" in google || "headers" in google) return;
            answer.set(
              [google.destination, google.configured, models.map((model) => model.id).join()].join(
                "/",
              ),
            );
          }}
        >
          <Text>Providers</Text>
        </Button>
      ));
    });
    ctx.slots.register({ name: "shell.leading" }, () => <Text>Authorized</Text>);
    ctx.inject(["speech"], (child) => {
      const speech = child.speech;
      child.slots.register({ name: "conversation.input.right", id }, () => (
        <Button
          testID="request"
          onPress={() => {
            void child.request<string>("read").then(answer.set, () => answer.set("expired"));
          }}
        >
          <Text>{speech.canPlay() ? String(child["org.example.owner"]) + pid() : "offline"}</Text>
        </Button>
      ));
    });
  });
  startBuiltins(store, [
    {
      metadata: { id: "optional", order: 2, packages: [] },
      policy: "disabled",
      inject: { services: ["org.example.owner"] },
      apply(ctx) {
        ctx.slots.register({ name: "conversation.input.right", id: "optional" }, () => (
          <Text>{"Local " + String(ctx["org.example.owner"])}</Text>
        ));
      },
    },
    {
      metadata: { id: "managed", order: 3, packages: [] },
      policy: "managed",
      inject: { plugins: ["voice"] },
      apply(ctx) {
        ctx.slots.register({ name: "conversation.input.right", id: "managed" }, () => (
          <Text>Managed</Text>
        ));
      },
    },
    {
      metadata: { id: "voice", order: 1, packages: [] },
      policy: "required",
      inject: { plugins: ["voice"] },
      apply(ctx) {
        ctx.slots.register({ name: "shell.bottom" }, () => <Text>Input</Text>);
        ctx.inject({ plugins: [{ name: "voice", components: ["output"] }] }, (child) => {
          const owner = device() + pid();
          child.provide("speech", { canPlay: () => device() + pid() === owner });
        });
      },
    },
  ]);
  return (
    <View>
      <Button testID="toggle" onPress={() => void controls.local[0].toggle()}>
        <Text>{"Switches " + controls.local.length}</Text>
      </Button>
      <Button testID="plugin" onPress={() => enabled.set(!enabled())}>
        <Text>Plugin</Text>
      </Button>
      <Button testID="component" onPress={() => component.set(!component())}>
        <Text>Component</Text>
      </Button>
      <Button testID="revoke" onPress={() => revoked.set(!revoked())}>
        <Text>Revoke</Text>
      </Button>
      <Button testID="switch" onPress={() => device.set("B")}>
        <Text>Switch</Text>
      </Button>
      <Button testID="restart" onPress={() => pid.set(2)}>
        <Text>Restart</Text>
      </Button>
      <Button testID="reply" onPress={() => resolve("stale")}>
        <Text>Reply</Text>
      </Button>
      <Slot name="shell.leading" store={store} />
      <Slot name="shell.bottom" store={store} />
      <Slot name="conversation.input.right" store={store} />
      <Text>{answer()}</Text>
      <Text>{error()}</Text>
    </View>
  );
});
