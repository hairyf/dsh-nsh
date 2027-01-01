import { host, keymap, mount, signal, Text, View } from "nsh";
import type { DshStore } from "../../shared/app-store";
import type { DownloadSettings, RuntimeInstallation } from "../../shared/domain-types";
import { createModelSetup, ModelSetup } from "../pages/model-setup";
import { RuntimeInstall } from "../pages/runtime-install";
import { createRuntimeSetup } from "../pages/runtime-setup";
import { FirstLaunch } from "../ui/first-launch";
import { NoticeToast } from "../ui/notice-toast";
import { colors } from "../../components/gallery-ui";
import type { MobileConnection } from "../utils/mobile-connection";

mount(() => {
  const params = host.params;
  const stage = signal(String(params.stage ?? "welcome"));
  const pageOnly = !["welcome", "providers", "key", "splash", "upgrade", "existing"].includes(
    stage(),
  );
  const upgrade = stage() === "upgrade" || !!params.upgrade;
  const component = () =>
    stage() === "node" ? "node" : stage() === "pnpm" || stage() === "existing" ? "pnpm" : "dsh";
  const saved = signal<DownloadSettings>({
    installSource:
      params.source === "npm" || params.source === "npmmirror" || params.source === "custom"
        ? params.source
        : "auto",
  });
  const info = (): RuntimeInstallation => {
    const part = component();
    const mb = 1000000;
    const total = part === "node" ? 38 : part === "pnpm" ? 6 : stage() === "download" ? 48 : 0;
    const { installSource } = saved();
    return {
      ...saved(),
      version: "0.4.0-rc.1",
      previousVersion: upgrade ? "0.3.0-rc.5" : undefined,
      component: part,
      existing: stage() === "existing",
      source:
        installSource !== "auto"
          ? installSource
          : ["metadata", "download", "verify", "extract"].includes(stage())
            ? "pypi"
            : "npmmirror",
      transfer: total
        ? { bytes: Math.round(total * mb * 0.68), total: total * mb, bytesPerSecond: 2300000 }
        : undefined,
    };
  };
  const ready = () => stage() === "ready";
  const fail = () => ({ message: "npm install failed (ETIMEDOUT)", safeMode: false });
  const startupFailure = signal(stage() === "failure" ? fail() : null);
  const models = signal<string[]>([]);
  const scope = signal("local");
  const writes = signal(0);
  const launch = () => {
    startupFailure.set(null);
    stage.set("npm-resolve");
  };
  const store = {
    deviceScope: scope,
    pairedComputers: () => [],
    channels: () => [],
    settings: () => ({ lang: params.lang === "en" ? "en" : "zh-CN" }),
    engineReady: ready,
    starting: () => !startupFailure() && !ready(),
    startupFailure,
    models,
    ensureRuntime: launch,
    runtime: () => ({
      profile: "nsh",
      connected: ready(),
      dshPid: ready() ? 123 : null,
      installation: ready() ? undefined : info(),
      phase: ready() ? "ready" : "downloading",
    }),
    progress: () => ({
      stage:
        component() !== "dsh"
          ? "tools-" + component()
          : ["welcome", "splash", "key", "providers", "upgrade"].includes(stage())
            ? "npm-download"
            : stage(),
      percent: info().transfer ? 68 : 0,
      message: "installing · 42 packages",
      elapsedSeconds: 17,
    }),
    catalogErrors: () => [],
    catalogPending: () => false,
    readCatalog() {},
    call() {},
    request(action: string) {
      if (action === "account/watch")
        return { revision: 1, credentialsRevision: 0, state: { status: "signed-out" } };
      if (action === "account/startSignIn") writes.update((n) => n + 1);
      return { status: "signed-out" };
    },
    async requestAsync(
      action: string,
      args: DownloadSettings & { apiKey?: string; revision?: number },
    ) {
      if (action === "runtime/environmentSource") {
        saved.set(args);
        return true;
      }
      if (!ready()) {
        writes.set(-1);
        throw Error("early request");
      }
      if (action === "providers/save") {
        if (args.apiKey !== "fixture-only" || args.revision !== 19) throw Error("invalid draft");
        writes.update((n) => n + 1);
        models.set(["fixture"]);
      }
      return { providers: [], revision: 19 };
    },
  } as unknown as DshStore;
  const connection = {} as MobileConnection;
  const setup = createRuntimeSetup(store);
  const show = createModelSetup(store, connection, setup);
  keymap.bind(
    {
      f6: () => {
        stage.set("failure");
        startupFailure.set(fail());
      },
      f7: () => {
        startupFailure.set(null);
        stage.set("ready");
      },
      f8: () => scope.set("other"),
    },
    { when: "always" },
  );
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <If when={!pageOnly} else={<RuntimeInstall store={store} info={info()} />}>
        <If when={show()} else={<Text testID="result">{"writes:" + writes()}</Text>}>
          <ModelSetup setup={setup} store={store} compact={false} connection={connection} />
        </If>
      </If>
      <NoticeToast />
      <If when={params.stage === "splash"}>
        <FirstLaunch />
      </If>
    </View>
  );
});
