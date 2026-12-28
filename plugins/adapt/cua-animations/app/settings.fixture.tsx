import { mount, signal, Text, View, windowSize } from "nsh";
import { Button } from "nsh/base";
import { Plugins } from "../../../../client/app/pages/extensions";
import type { DshStore } from "../../../../client/shared/app-store";
import { createManagement } from "../../../../client/shared/management";
import { cuaAnimationsMeta as meta } from "../meta";

interface SettingsWrite {
  ns: string;
  expectedRevision: number;
  ops: { op: string; path: string[]; value: boolean }[];
}

mount(() => {
  const selected = signal("");
  const device = signal(1);
  const settings = () => ({ lang: "en" });
  const runtime = () => ({ connected: true, profile: "web", dshPid: device() });
  const management = createManagement({
    snapshot: { settings: settings() },
    requestAsync: async (action: string) => {
      const row = { moduleName: meta.packageName, entryId: "include:cua-animations" };
      if (action === "plugins/list") return [{ ...row, enabled: true, fiberPhase: "active" }];
      if (action === "plugins/bundles")
        return [
          {
            name: meta.embeddedIn,
            rows: [{ ...row, rowId: meta.hostRowId }],
            enabled: true,
            installed: false,
          },
        ];
      return [];
    },
  } as unknown as Parameters<typeof createManagement>[0]);
  const status = signal("");
  let available = true,
    writable = true,
    revision = 1,
    blocked = false,
    conflict = false;
  let finish: (() => void) | undefined;
  const view = () => ({
    ns: "ui-cua",
    revision,
    value: { enabled: true, blockAnimations: blocked },
  });
  const store = {
    management,
    settings,
    runtime,
    deviceScope: () => String(device()),
    requestAsync: async (
      action: string,
      { method, args }: { method: string; args: SettingsWrite },
    ) => {
      if (action !== "dsh/rpc") throw Error(action);
      if (method === "cuaAccess/animationsAvailable") return available;
      if (method === "settings/describe") return { writable, namespaces: [view()] };
      if (
        method !== "settings/mutate" ||
        args.ns !== "ui-cua" ||
        args.expectedRevision !== revision ||
        args.ops.length !== 1 ||
        args.ops[0].op !== "set" ||
        args.ops[0].path.join(".") !== "blockAnimations"
      ) {
        throw Error("Unexpected write");
      }
      revision++;
      if (conflict) {
        conflict = false;
        throw Error("settings/conflict");
      }
      const saved = { ...view(), value: { enabled: true, blockAnimations: args.ops[0].value } };
      status.set("saving");
      await new Promise<void>((resolve) => {
        finish = resolve;
      });
      if (revision === saved.revision) blocked = saved.value.blockAnimations;
      status.set("saved");
      return saved;
    },
  } as unknown as DshStore;
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
        <Button onPress={() => finish?.()}>
          <Text>Finish</Text>
        </Button>
        <Button
          onPress={() => {
            conflict = true;
          }}
        >
          <Text>Conflict</Text>
        </Button>
        <Button
          onPress={() => {
            writable = false;
          }}
        >
          <Text>Lock</Text>
        </Button>
        <Button
          onPress={() => {
            available = false;
          }}
        >
          <Text>Unavailable</Text>
        </Button>
        <Button
          onPress={() => {
            revision++;
            device.set(2);
          }}
        >
          <Text>Switch</Text>
        </Button>
        <Text>{status()}</Text>
      </View>
      <Plugins
        store={store}
        compact={windowSize().width < 840}
        configuration={selected}
        configure={selected.set}
        navigate={() => {}}
      />
    </View>
  );
});
