import { kernelFor } from "../shared/runtime";
import { computed, effect, linkedSignal, signal, untracked, Text, View } from "nsh";
import type { AppPluginAdapter } from "@dsh-nsh/extensions";
import { KernelDialog, InstallProgress, messages, autoLogin } from "./dialog";
export { KernelDialog };
import { colors, Button } from "../../../../client/components/gallery-ui";
import { ConfigurationPage } from "../../../../client/app/pages/configuration-page";
import { Note } from "../../../../client/app/pages/layout";
import type { DshStore } from "../../../../client/shared/app-store";
import { usable, type KernelStatus } from "../shared/picker";
import { KernelIcon } from "./icons";
export type Id = KernelStatus["id"];
import { isInstallActive, isLoginActive } from "../shared/picker";
import type { KernelUpdate } from "../shared/types";
export function operation(k: KernelStatus) {
  if (isInstallActive(k)) return "install";
  if (isLoginActive(k)) return "auth";
}
// dsh-third-kernel/src/client/components/kernel-settings.tsx
export function kernelActions(kernel: KernelStatus, update?: KernelUpdate): Record<'signedIn' | 'install' | 'login' | 'upgrade' | 'uninstall', boolean> {
  const signedIn = kernel.installed && kernel.auth === 'ok'
  return {
    signedIn,
    install: !kernel.installed,
    login: kernel.installed && kernel.auth === 'missing',
    upgrade: kernel.installed && update?.manageable === true && update.updateAvailable && Boolean(update.latestVersion),
    uninstall: kernel.installed && update?.manageable === true,
  }
}

function translate(store: DshStore) {
  return (zh: string, en: string) => (store.settings().lang === "zh-CN" ? zh : en);
}
const line = {
  flexDirection: "row",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 8,
  minHeight: 38,
} as const;
function KernelRow(p: { store: DshStore; item: KernelStatus; revision: number; first: boolean }) {
  const picker = kernelFor(p.store),
    m = () => messages(p.store);
  const k = () => p.item;
  const installing = () => operation(k()) === "install",
    logging = () => operation(k()) === "auth";
  const unverified = () => k().installed && !logging() && k().auth === "unknown" && !usable(k());
  const modal = signal(false);
  const signature = computed(() =>
    JSON.stringify([
      p.revision,
      k().id,
      k().installed,
      installing(),
      k().version,
      k().executablePath,
    ]),
  );
  type Update = Awaited<ReturnType<typeof picker.check>>;
  const result = signal<{ key: string; value: Update | null } | null>(null);
  const update = () => (result()?.key === signature() ? result()?.value : undefined);
  const path = linkedSignal<string | undefined>(() => {
    void signature();
    return undefined;
  });
  const confirming = () => !!path() && path() === k().executablePath && !installing();
  const actions = computed(()=>kernelActions(k(), update() ?? undefined));
  const canRemove = () => actions().uninstall && !!k().executablePath;
  const busy = () => picker.busy() || picker.detectFailed();
  effect(() => {
    const key = signature();
    const item = untracked(k);
    if (!p.revision || !item.installed || operation(item) === 'install') return;
    let stale = false;
    const token = picker.generation();
    const finish = (value: Update) => {
      if (!stale && picker.available() && picker.generation() === token)
        result.set({ key, value: value ?? null });
    };
    void untracked(() => picker.check(item)).then(finish, () => finish(undefined));
    return () => {
      stale = true;
    };
  });
  effect(() => {
    const job = operation(k());
    if (!job || modal() || picker.busy()) return;
    const timer = setTimeout(() => {
      if (!modal() && operation(k()) === job) void picker.manage(k(), job, "status");
    }, 1500);
    return () => clearTimeout(timer);
  });
  function manage() {
    modal.set(true);
    const item = k();
    if (unverified()) void picker.load("auth", item.id);
    else void autoLogin(picker,item);
  }
  function remove() {
    if (!confirming() || busy() || logging() || !canRemove()) return;
    const expectedPath = path();
    path.set(undefined);
    void picker.manage(k(), "install", "uninstall", { expectedPath });
  }
  return (
    <View
      style={{
        gap: 8,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderTopWidth: p.first ? 0 : 0.5,
        borderColor: colors.border,
      }}
    >
      <View style={line}>
        <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 10, maxWidth: "100%" }}>
          <KernelIcon id={k().id} size={18} />
          <View style={{ flexShrink: 1 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <Text style={{ fontSize: 13, lineHeight: 20, fontWeight: "500", color: colors.text }}>
                {k().name}
              </Text>
              <If when={!picker.detecting() && actions().signedIn}>
                <Text
                  accessibilityLabel={m().signedIn}
                  style={{ fontSize: 10, color: colors.up }}
                >
                  ●
                </Text>
              </If>
              <If when={!picker.detecting() && usable(k()) && k().auth === "unknown"}>
                <Note text={m().customProvider} />
              </If>
            </View>
            <If when={!!k().version}>
              <Text
                style={{ fontSize: 12, lineHeight: 18, color: colors.muted }}
              >{`v${k().version}`}</Text>
            </If>
          </View>
        </View>
        <View
          style={{
            flexDirection: "row",
            gap: 6,
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "flex-end",
            marginLeft: "auto",
            maxWidth: "100%",
          }}
        >
          <If when={installing()}>
            <Button
              size="small"
              testID={`kernel-cancel-${k().id}`}
              label={m().cancel}
              variant="secondary"
              disabled={picker.busy()}
              onPress={() => void picker.manage(k(), "install", "cancel")}
            />
          </If>
          <If when={!installing() && actions().install}>
            <Button
              size="small"
              testID={`kernel-install-${k().id}`}
              label={m().install}
              variant="secondary"
              disabled={busy() || !k().install?.supported}
              onPress={() => void picker.manage(k(), "install", "start")}
            />
          </If>
          <If when={!installing() && k().installed}>
            <If
              when={
                actions().upgrade
              }
            >
              <Button
                size="small"
                testID={`kernel-upgrade-${k().id}`}
                label={`${m().upgrade} ${update()?.latestVersion}`}
                disabled={busy() || logging() || confirming() || !k().executablePath}
                onPress={() =>
                  void picker.manage(k(), "install", "upgrade", {
                    expectedPath: k().executablePath,
                  })
                }
              />
            </If>
            <Button
              size="small"
              testID={`kernel-manage-${k().id}`}
              variant={unverified() || actions().login ? "primary" : "secondary"}
              label={
                unverified()
                  ? m().redetect
                  : actions().login
                    ? m().login
                    : m().manageKernel
              }
              disabled={busy() || confirming()}
              onPress={manage}
            />
            <Button
              size="small"
              testID={`kernel-uninstall-${k().id}`}
              variant="ghost"
              label={m().uninstall}
              disabled={busy() || logging() || confirming() || !canRemove()}
              onPress={() => path.set(k().executablePath)}
            />
          </If>
        </View>
      </View>
      <If when={installing()}>
        <View testID="kernel-progress" style={{ gap: 8 }}>
          <InstallProgress store={p.store} item={k()} />
        </View>
      </If>
      <If when={unverified() && !picker.detecting() && !installing()}>
        <Note text={k().authError === "network" ? m().authNetworkError : m().authUnknown} />
      </If>
      <If when={k().installed && !installing() && update() === null}>
        <Note text={m().checkFailed} />
      </If>
      <If when={k().installJob?.stage === "failed" && !!k().installJob?.error}>
        <Note error text={k().installJob!.error!} />
      </If>
      <If when={!k().installed && !k().install?.supported}>
        <Note text={m().installUnsupported} />
      </If>
      <If when={confirming()}>
        <KernelDialog
          store={p.store}
          current={k}
          uninstall={{ path: path()!, confirm: remove }}
          close={() => path.set(undefined)}
        />
      </If>
      <If when={modal()}>
        <KernelDialog store={p.store} current={k} close={() => modal.set(false)} />
      </If>
    </View>
  );
}
type Props = Parameters<NonNullable<AppPluginAdapter["configuration"]>["render"]>[0];

export function KernelSettings(p: Props) {
  const picker = kernelFor(p.store),
    t = translate(p.store),
    revision = signal(0);
  async function refresh() {
    const generation = picker.generation();
    await picker.load(true);
    if (generation === picker.generation() && picker.available()) revision.update((n) => n + 1);
  }
  void refresh();
  return (
    <ConfigurationPage
      inlineTitle={p.inline ? t("设置", "Settings") : undefined}
      id="kernel"
      compact={p.compact}
      title={messages(p.store).manage}
      description=""
      refreshLabel={picker.detecting() ? messages(p.store).checking : messages(p.store).redetect}
      busy={picker.busy()}
      refresh={refresh}
      backLabel={t("返回插件", "Back to plugins")}
      back={p.back}
    >
      <If when={!!picker.error()}>
        <Note error text={picker.error()} />
      </If>
      <If when={!!picker.kernels().length}>
        <View style={{ borderRadius: 16, borderWidth: 0.5, borderColor: colors.border }}>
          <Each of={picker.kernels()} key={(k) => k.id}>
            {(k, i) => (
              <KernelRow store={p.store} item={k()} revision={revision()} first={i() === 0} />
            )}
          </Each>
        </View>
      </If>
      {p.components}
    </ConfigurationPage>
  );
}
