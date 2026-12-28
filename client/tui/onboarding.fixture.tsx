import { mount, signal } from "nsh";
import type { DshStore } from "../shared/app-store";
import { Onboarding } from "./pages/onboarding";

mount(() => {
  const settings = signal({
    lang: "zh-CN",
    colorScheme: "system",
    launchpad: true,
    minimal: false,
    vimMode: false,
    smoothStreaming: true,
    thinkingFold: false,
    turnUsageRow: true,
    foldTerminalCommand: true,
    jobGroupFold: false,
    notificationsEnabled: false,
  });
  const attempts = signal(0);
  const store = {
    settings,
    updateSettings: (patch: Partial<ReturnType<typeof settings>>) =>
      settings.update((old) => ({ ...old, ...patch })),
    deviceScope: () => "local",
    engineReady: () => true,
    starting: () => false,
    runtime: () => ({ connected: true, phase: "ready" }),
    request: () => ({ subscription: "test", revision: 1, state: { status: "credential-stored" } }),
    notice: signal(null),
    overlay: signal(null),
    activeSessionId: () => null,
    currentModel: () => null,
    readCatalog: () => attempts.update((n) => n + 1),
    catalogPending: () => false,
    catalogErrors: () => (attempts() === 1 ? ["连接超时"] : []),
    models: () => (attempts() >= 2 ? [{ id: "a" }, { id: "b" }] : []),
  } as unknown as DshStore;
  return <Onboarding store={store} onBack={() => {}} />;
});
