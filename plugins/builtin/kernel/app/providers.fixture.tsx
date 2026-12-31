import { host, mount, signal, Text } from "nsh";
import { startBuiltins } from "../../../../client/inject/builtins";
import { Palette } from "../../../../client/app/ui/palette";
import type { DshStore } from "../../../../client/shared/app-store";
import { metadata } from "../meta";
import * as plugin from "../apply";

mount(() => {
  const overlay = signal<string | null>("model");
  const picked = signal("");
  const models = [
    "local-claude-code", "local-codex-cli", "local-antigravity",
    "third-kernel-codex", "third-kernel-claude", "third-kernel-agy",
  ].map((provider) => ({ provider, id: "default", label: "Default" }));
  models.push({ provider: "third-kernel-agy", id: "orchestrator", label: "Orchestrator (Neon)" });
  const store = {
    overlay,
    models: () => models,
    modelKey: (m: typeof models[number]) => m.provider + "/" + m.id,
    currentModel: () => models[host.params.local ? 0 : 5],
    settings: () => ({ lang: "zh-CN" }),
    transcript: () => ({}),
    catalogPending: () => false,
    catalogErrors: () => [],
    deviceScope: () => "fixture",
    engineReady: () => true,
    extensions: { kernel: { generation: () => 0, invalidate() {} } },
    runtime: signal({ dshPid: 1 }),
    management: {
      plugins: () => [],
      bundles: () => [{ name: "dsh-third-kernel", installed: true, enabled: true }],
    },
  } as unknown as DshStore;
  startBuiltins(store, [{ metadata, ...plugin }]);
  return <><Text>{picked()}</Text><Palette store={store} pickModel={picked.set} close={() => overlay.set(null)} /></>;
});
