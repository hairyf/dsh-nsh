import { host, mount, signal, Text, View, windowSize } from "nsh";
import { Button } from "nsh/base";
import { Backend } from "dsh-native";
import { createDshStore, type DshStore } from "../../../../../client/shared/app-store";
import { startBuiltins } from "../../../../../client/inject/builtins";
import { intentSettings } from "../../app/intent";

mount(() => {
  const device = signal("A");
  const saved = signal("none"),
    go = signal("");
  const pinned = signal(false);
  const room = { id: "studio", name: "Editors", named: true };
  const revision = signal(1);
  let removeSetting = () => {};
  const prefs: Record<string, unknown> = { memoryAutoRecall: true };
  let fail = !!host.params.fail;
  let release = () => {};
  const store = {
    ...createDshStore(new Backend()),
    settings: () => ({ lang: "en", colorScheme: "dark", chatTextSize: "normal" }),
    runtime: () => ({ dshPid: 1, revision: revision() }),
    engineReady: () => true,
    deviceScope: device,
    async requestAsync(
      _: string,
      { body }: { body: { endpoint: string; payload: Record<string, unknown> } },
    ) {
      if (body.endpoint === "state")
        return {
          ok: true,
          value: {
            bots: [],
            rooms: host.params.room ? [room] : [],
            revision: 1,
            prefs,
            models: [{ name: "Cloud", ref: "cloud/default" }],
          },
        };
      if (body.endpoint === "voice-status") return { ok: false, error: { message: "unavailable" } };
      if (body.endpoint === "settings-intent") {
        if (host.params.room)
          return { ok: true, value: { items: [{ id: "room:studio:name", value: "Studio" }] } };
        if (host.params.delay)
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        return {
          ok: true,
          value: {
            items: [
              { id: "memoryAutoRecall", value: false },
              { id: "notes:pin", value: true },
            ],
          },
        };
      }
      if (body.endpoint === "update-room") {
        if (body.payload.id !== room.id) throw Error("Unknown team");
        room.name = String(body.payload.name);
        saved.set(room.name);
        return { ok: true, value: { room } };
      }
      if (body.endpoint === "set-prefs") {
        if (fail) {
          fail = false;
          throw Error("Disconnected");
        }
        Object.assign(prefs, body.payload);
        saved.set(String(prefs.memoryAutoRecall));
        return { ok: true, value: prefs };
      }
      throw Error(body.endpoint);
    },
  } as unknown as DshStore;
  startBuiltins(store, [
    {
      policy: "required",
      metadata: { id: "notes", order: 1, packages: [] },
      inject: {},
      apply(ctx) {
        removeSetting = ctx.settings.register({
          id: "pin",
          title: "Pinned",
          kind: "switch",
          get: pinned,
          set: (value) => {
            pinned.set(value);
          },
        });
      },
    },
  ]);
  const Assistant = intentSettings((_, en) => en)[0].render;
  return (
    <View style={{ flex: 1 }}>
      <Text>{device() + "/" + saved() + "/" + pinned()}</Text>
      <Text>{go()}</Text>
      <Button testID="swap" onPress={() => device.set("B")}>
        Switch device
      </Button>
      <Button testID="deliver" onPress={() => release()}>
        Deliver
      </Button>
      <Button testID="unregister" onPress={() => removeSetting()}>
        Unregister
      </Button>
      <Button testID="same-device" onPress={() => revision.set(2)}>
        Refresh runtime
      </Button>
      <Assistant
        store={store}
        compact={windowSize().width < 600}
        select={go.set}
        openSettings={go.set}
        back={() => {}}
      />
    </View>
  );
});
