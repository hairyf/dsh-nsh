import { host, keymap, mount, platform, signal, Text, View } from "nsh";
import { startBuiltins } from "../../../../client/inject/builtins";
import { Slot } from "../../../../client/inject/slots";
import { ModelSettings } from "../../../../client/app/features/chat/composer-dock";
import { Palette } from "../../../../client/app/ui/palette";
import type { DshStore } from "../../../../client/shared/app-store";
import * as plugin from "../apply";
import { metadata, team } from "../meta";

mount(() => {
  const active = signal<string | null>(host.params.draft ? null : "session");
  const installed = signal(true);
  const enabled = signal(false);
  const child = signal(false);
  const device = signal("local");
  const overlay = signal<string | null>(platform.desktop ? null : "model");
  const receipt = signal("");
  const model = { provider: "test", label: "Reasoner", id: "model", efforts: ["high"] };
  let fail = !!host.params.retry;
  let release: (() => void) | undefined;
  const transcript = () => ({
    backend: "dsh",
    model: "model",
    effort: "high",
    items: [{ role: "user" }],
    team: {
      enabled: enabled(),
      members: [],
      tasks: [
        {
          id: "one",
          title: "Review",
          status: "pending",
          ready: false,
          description: "Review files",
          assignee: "Alex",
        },
      ],
    },
  });
  const store = {
    activeSessionId: active,
    deviceScope: device,
    draftGeneration: () => 0,
    runtime: () => ({ connected: true, dshPid: 1 }),
    engineReady: () => true,
    management: {
      bundles: () => [],
      plugins: () =>
        installed() ? [{ moduleName: team.packageName, enabled: true, fiberPhase: "active" }] : [],
    },
    settings: () => ({ lang: "zh-CN", defaultEffort: "high" }),
    sessions: () => [{ id: "session", parentSessionId: child() ? "parent" : null }],
    conversation: transcript,
    transcript,
    syncing: () => false,
    sending: () => false,
    syncError: () => "",
    models: () => [model],
    currentModel: () => model,
    choiceName: () => "高",
    modelKey: () => "test/model",
    catalogPending: () => false,
    catalogErrors: () => [],
    overlay,
    showNotice: (_title: string, note: string) => receipt.set(note),
    refreshActiveTranscript: () => enabled.update((value) => !value),
    async requestAsync(name: string, args: { enabled?: boolean; sessionId?: string } = {}) {
      if (name === "team/default" && args.enabled == null) {
        if (fail) {
          fail = false;
          throw new Error("offline");
        }
        return { enabled: false };
      }
      if (args.sessionId !== active()) throw new Error("wrong session");
      if (host.params.delay)
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      receipt.set(name + " " + args.enabled);
      return { defaultSaved: !host.params.partial };
    },
  } as unknown as DshStore;
  startBuiltins(store, [{ metadata, ...plugin }]);
  keymap.bind(
    {
      "mod+shift+1": () => installed.update((value) => !value),
      "mod+shift+2": () => child.set(true),
      "mod+shift+3": () => active.set("other"),
      "mod+shift+4": () => active.set("session"),
      "mod+shift+5": () => device.set("remote"),
      "mod+shift+6": () => release?.(),
    },
    { when: "always" },
  );
  return (
    <View style={{ flex: 1, padding: 20, justifyContent: "center" }}>
      <Text>{receipt()}</Text>
      <Slot name="conversation.session.panel.section" store={store} />
      <If when={platform.desktop}>
        <ModelSettings store={store} />
      </If>
      <If when={!!overlay()}>
        <Palette store={store} close={() => overlay.set(null)} />
      </If>
      <Slot name="shell.overlay" store={store} />
    </View>
  );
});
