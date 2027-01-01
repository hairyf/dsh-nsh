import { startBuiltins } from "../../../../client/inject/builtins";
import { metadata } from "../meta";
import * as plugin from "../apply";
import { Button } from "nsh/base";
import { thirdKernelAppPlugin } from "./index";
import { Palette } from "../../../../client/app/ui/palette";
import { effect, host, mount, signal, Text, View } from "nsh";
import { ComposerDock } from "../../../../client/app/features/chat/composer-dock";
import type { DshStore } from "../../../../client/shared/app-store";
import { kernelFor } from "../shared/runtime";
import { getActiveAppPlugins, getSidebarPluginItems } from "../../../../client/inject/app";

mount(() => {
  const model = signal("original");
  const notice = signal("");
  const showNotice: DshStore["showNotice"] = (title, detail, level) => {
    notice.set(`${level}:${title}:${detail}`);
  };
  const overlay = signal<string | null>(null);
  const provider = signal("native"),
    enabled = signal(true);
  const session = signal<string | null>("session-A");
  const draftSetup = signal<ReturnType<DshStore["draftSetup"]>>({
    model: { provider: "local", model: "prior", reasoningEffort: "high" },
  });
  const chooseSetup: DshStore["chooseSetup"] = (pick) =>
    draftSetup.update((old) => ({ ...old, ...pick }));
  let rejectSwitch = true,
    setup = false,
    refuse = false,
    draftVersion = 0;
  const pending = signal(false),
    cancelled = signal(""),
    device = signal("A"),
    returned = signal(false);
  let finishLogin: () => void = () => {};
  const missing = {
    id: "claude",
    name: "Claude Code",
    installed: false,
    auth: "missing",
    install: { supported: true },
    models: [],
  };
  async function requestAsync<T>(action: string, args: Record<string, any> = {}) {
    if (pending() && args.path === "/api/third-kernel/auth") {
      const claude = {
        id: "claude",
        name: "Claude Code",
        installed: true,
        auth: "missing",
        models: [],
      };
      if (args.body.action === "login") {
        await new Promise<void>((resolve) => {
          finishLogin = resolve;
        });
        returned.set(true);
        return { kernel: { ...claude, loginJob: { loginId: "late", state: "waiting" } } } as T;
      }
      if (args.body.action === "cancel") {
        cancelled.set(args.body.loginId);
        return { kernel: claude } as T;
      }
    }
    if (device() === "B" && args.path === "/api/third-kernel/detect")
      return {
        kernels: [
          { ...missing, installed: true, loginJob: { loginId: "other", state: "waiting" } },
        ],
      } as T;
    if (setup && args.path === "/api/third-kernel/detect")
      return {
        kernels: [
          {
            id: "codex",
            name: "Codex",
            installed: true,
            version: "1.0.0",
            auth: "missing",
            models: [],
          },
          missing,
        ],
      } as T;
    if (setup && args.path === "/api/third-kernel/install" && args.body.kernelId === "claude") {
      if (args.body.action === "cancel") return { kernel: missing } as T;
      if (["start", "status"].includes(args.body.action))
        return {
          kernel: {
            ...missing,
            installJob: { stage: "output", progress: 30, progressText: "npm WARN" },
          },
        } as T;
    }
    if (
      action === "dsh/http" &&
      args.path === "/api/third-kernel/detect" &&
      (args.body.authOnly || args.body.refresh)
    ) {
      if (args.body.kernelIds?.length === 1 && args.body.kernelIds[0] === "agy")
        return {
          kernels: [{ id: "agy", name: "Antigravity", installed: true, auth: "ok", models: [] }],
        } as T;
      await new Promise((resolve) => setTimeout(resolve, 1400));
      return {
        kernels: [
          {
            id: "codex",
            name: "Codex",
            installed: true,
            auth: provider() === "native" ? "ok" : "missing",
            models: [],
          },
          {
            id: "claude",
            name: "Claude Code",
            installed: true,
            auth: "missing",
            models: [],
            ...(pending() ? { loginJob: { state: "cancelled", loginId: "old" } } : {}),
          },
          { id: "agy", name: "Antigravity", installed: true, auth: "unknown", models: [] },
        ],
      } as T;
    }
    if (
      args.path === "/api/third-kernel/auth" &&
      args.body.action === "login" &&
      args.body.kernelId === "claude"
    )
      return {
        kernel: { id: "claude", name: "Claude Code", installed: true, auth: "ok", models: [] },
      } as T;
    if (args.path === "/api/third-kernel/select" && refuse) {
      refuse = false;
      throw Error("Selection refused");
    }
    if (args.path === "/api/third-kernel/select" && args.body.kernelId === "agy" && rejectSwitch) {
      rejectSwitch = false;
      throw Error("Selection refused");
    }
    if (args.path === "/api/third-kernel/select" && args.body.sessionId === session())
      return {
        ok: true,
        provider: args.body.kernelId === null ? "native" : "third-kernel-" + args.body.kernelId,
        model: args.body.kernelId === null ? "original" : args.body.kernelId + "-model",
      } as T;
    throw Error("Unexpected request");
  }
  function modelSelected(_: string, id: string, name: string) {
    provider.set(id);
    model.set(name);
  }
  const store = {
    showNotice,
    draftGeneration: () => draftVersion,
    draftSetup,
    chooseSetup,
    requestAsync,
    modelSelected,
    overlay,
    models: () => [],
    sessionProvider: () => (session() ? provider() : draftSetup().model?.provider),
    deviceScope: device,
    activeSessionId: session,
    engineReady: () => true,
    settings: () => ({ lang: "zh-CN" }),
    currentModel: () => ({ label: "DeepSeek", efforts: host.params.stats ? [] : ["high"] }),
    choiceName: () => (host.params.stats ? "工作区读写" : "完全访问"),
    transcript: () => ({
      backend: "dsh",
      goal: {},
      timeline: { tasks: [] },
      todos: [],
      metrics: host.params.stats
        ? { sessionStats: { turns: 1, steps: 1, decodeTokens: 53, decodeMs: 1000 } }
        : undefined,
    }),
    management: {
      plugins: () => [],
      bundles: () => [{ name: "dsh-third-kernel", installed: true, enabled: enabled() }],
    },
  } as unknown as DshStore;
  store.runtime = signal({ dshPid: 1 } as ReturnType<DshStore["runtime"]>);
  startBuiltins(store, [{ metadata, ...plugin }]);
  const picker = () => (getActiveAppPlugins(store).length ? kernelFor(store) : undefined);
  effect(() => {
    const active = picker();
    if (device() === "B" && active) queueMicrotask(() => void active.load("auth"));
  });
  return (
    <View style={{ flex: 1, justifyContent: "center", paddingHorizontal: 12, gap: 20 }}>
      <If when={!!notice()}>
        <Text>{notice()}</Text>
      </If>
      <Text>{provider()}</Text>
      <Text>{model()}</Text>
      <Text>{`sidebar:${getSidebarPluginItems(store, (z) => z).length}`}</Text>
      <Button testID="late" onPress={() => (pending() ? finishLogin() : pending.set(true))}>
        <Text>{`Late:${cancelled()}`}</Text>
      </Button>
      <If when={pending()}>
        <Button testID="device" onPress={() => device.set("B")}>
          <Text>{`Device:${device()}:${picker()?.kernels()[0]?.loginJob?.loginId ?? "-"}:${returned() ? "done" : "pending"}`}</Text>
        </Button>
      </If>
      <Button
        testID="kernel-command"
        onPress={() => {
          overlay.set("plugin:kernel");
          void kernelFor(store).load("auth");
        }}
      >
        <Text>/kernel</Text>
      </Button>
      <Button
        testID="setup"
        onPress={() => {
          setup = true;
        }}
      >
        <Text>Setup</Text>
      </Button>
      <Button
        testID="draft"
        onPress={() => {
          draftVersion++;
          session.set(session() ? null : "session-A");
          draftSetup.update((old) => ({ ...old }));
        }}
      >
        <Text>Draft</Text>
      </Button>
      <Button
        testID="refuse"
        onPress={() => {
          refuse = true;
        }}
      >
        <Text>Refuse</Text>
      </Button>
      <Text>{`draft:${draftSetup().model?.provider}/${draftSetup().model?.model}/${draftSetup().model?.reasoningEffort ?? "-"}`}</Text>
      <If when={enabled() && !!session()}>
        {thirdKernelAppPlugin.sessionBadge!({ store, sessionId: "session-A", header: true })}
      </If>
      <ComposerDock store={store} onOpenPage={() => {}} />
      <Button testID="disable" onPress={() => enabled.set(false)}>
        <Text>Disable</Text>
      </Button>
      <If when={!!overlay()}>
        <Palette store={store} close={() => overlay.set(null)} />
      </If>
    </View>
  );
});
