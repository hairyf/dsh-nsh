import { computed, cleanup, signal, Text, View } from "nsh";
import { buttonLook, colors } from "../../../../client/components/gallery-ui";
import { breadcrumbText } from "../../../../client/app/ui/breadcrumb";
import { Button } from "nsh/base";
import type { AppPluginAdapter, ComposerEndProps } from "../../../../client/inject/app-types";
import { thirdKernelMeta as meta } from "../meta";
import { isInstallActive, isLoginActive } from "../shared/picker";
import {
  canUseKernel,
  KERNEL_IDS,
  KERNEL_META as brands,
  kernelIdFromProvider,
  isKernelId,
} from "../shared/constants";
import { resolveMessages } from "./locales";
import { KernelIcon } from "./icons";
import { operation, KernelDialog, KernelSettings } from "./settings";
import { messages, autoLogin } from "./dialog";

import { chooseDraft } from "../shared/draft";

// dsh-third-kernel/src/client/components/hero-kernel-picker.tsx
function menuState(kernel:import('../shared/types').KernelStatus,messages:ReturnType<typeof resolveMessages>,checking:boolean){
    const installing = isInstallActive(kernel)
    const loggingIn = isLoginActive(kernel)
    const ready = !checking && !loggingIn && !installing && kernel.installed && canUseKernel(kernel)
    const statusHint = installing
      ? messages.operationLabel[kernel.installJob?.operation ?? 'install'](kernel.name)
      : loggingIn
        ? messages.loggingInKernel(kernel.name)
        : !kernel.installed
            ? kernel.install.supported ? messages.clickToInstall : messages.installUnsupported
            : kernel.auth === 'unknown'
              ? kernel.authError === 'network' ? messages.networkErrorShort : messages.redetect
              : messages.clickToSignIn

  return {ready,statusHint};
}
type Store = ComposerEndProps["store"];
function owner(s: Store) {
  const sid = s.activeSessionId();
  if (!sid) s.draftSetup(); // Re-evaluate on draft changes; generation itself is not a signal.
  return JSON.stringify([s.deviceScope(), sid, sid ? null : s.draftGeneration()]);
}
function HeaderDetail(p: { store: Store; id: keyof typeof brands; sessionId: string }) {
  const picker = p.store.extensions.kernel;
  const open = signal(false);
  const current = computed(() => picker.kernels().find((k) => k.id === p.id));
  let disposed = false;
  cleanup(() => {
    disposed = true;
  });
  async function show() {
    if (!picker.available() || picker.busy()) return;
    const token = picker.generation();
    const item = current();
    if (item) {
      open.set(true);
      void picker.load("auth", item.id);
      return;
    }
    await picker.load("auth");
    if (
      disposed ||
      !picker.available() ||
      token !== picker.generation() ||
      p.store.activeSessionId() !== p.sessionId
    )
      return;
    if (!current()) {
      p.store.overlay.set("plugin:kernel");
      return;
    }
    open.set(true);
  }
  return (
    <View>
      <Button
        testID="kernel-header"
        accessibilityLabel={brands[p.id].name}
        onPress={show}
        {...buttonLook("ghost", {
          size: "small",
          style: { paddingHorizontal: 0, gap: 4 },
        })}
      >
        <KernelIcon id={p.id} size={13} />
        <Text style={{ ...breadcrumbText, color: colors.text }}>{brands[p.id].shortName}</Text>
      </Button>
      <If when={open() && !!current()}>
        <KernelDialog store={p.store} current={current} close={() => open.set(false)} />
      </If>
    </View>
  );
}
function Picker(props: ComposerEndProps) {
  const Trigger = props.Trigger;
  const s = props.store;
  const scope = owner(s);
  const active = computed(
    () => Object.values(brands).find(item=>s.sessionProvider()===item.provider),
  );
  const current = computed(() =>
    s.extensions.kernel.kernels().find((k) => k.id === s.extensions.kernel.target()),
  );
  function open() {
    s.overlay.set("plugin:kernel");
    void s.extensions.kernel.load("auth");
  }
  cleanup(() => {
    if (s.overlay() === "plugin:kernel") s.overlay.set(null);
    s.extensions.kernel.target.set(null);
  });
  return (
    <>
      <If when={!s.activeSessionId()}>
        <Trigger
          testID="chat-kernel"
          label={active()?.name ?? messages(s).heroTriggerDefault}
          onPress={open}
        />
      </If>
      <If when={!!current()}>
        <KernelDialog
          store={s}
          sessionId={s.activeSessionId()}
          activateDraft={(id) => {
            if (owner(s) === scope && s.extensions.kernel.available()) chooseDraft(s, id);
          }}
          current={current}
          close={() => s.extensions.kernel.target.set(null)}
        />
      </If>
    </>
  );
}
export const thirdKernelAppPlugin: AppPluginAdapter = {
  meta,
  mountPoints: [
    "app.composer.end",
    "app.configuration",
    "app.palette",
    "app.session.leading",
    "app.session.header",
  ],
  sessionBadge: (p) => {
    const id = () => {
      const provider =
        p.store.sessionProvider(p.sessionId) ?? p.session?.().projectionValues?.modelProvider;
      return kernelIdFromProvider(typeof provider === "string" ? provider : undefined);
    };
    if (!p.header)
      return (
        <If when={id()}>
          {(kernel) => (
            <View accessibilityLabel={brands[kernel()].name} style={{ opacity: 0.8 }}>
              <KernelIcon id={kernel()} size={13} />
            </View>
          )}
        </If>
      );
    return (
      <Each
        of={id() ? [id()!] : []}
        key={(key) => JSON.stringify([p.store.deviceScope(), p.sessionId, key])}
      >
        {(key) => <HeaderDetail store={p.store} id={key()} sessionId={p.sessionId} />}
      </Each>
    );
  },
  palette: {
    kind: "plugin:kernel",
    modelProviders: Object.fromEntries(KERNEL_IDS.map((id) => {
      const local = { codex: "local-codex-cli", claude: "local-claude-code", agy: "local-antigravity" };
      return [brands[id].provider, {
        name: "Kernel " + brands[id].shortName,
        icon: (size: number) => <KernelIcon id={id} size={size} />,
        replacesDefaultOf: local[id],
      }];
    })),
    loading: (s) =>
      s.extensions.kernel.busy() ? (s.settings().lang === "zh-CN" ? "正在检测…" : "Checking…") : "",
    rows(s, close) {
      const picker = s.extensions.kernel;
      if (picker.busy()) return [];
      const t = (cn: string, en: string) => (s.settings().lang === "zh-CN" ? cn : en);
      const sid = s.activeSessionId(),
        scope = owner(s),
        token = picker.generation();
      const valid = () => scope === owner(s) && token === picker.generation() && picker.available();
      const available = picker.kernels().filter((k) => isKernelId(k.id));
      const failure = picker.failedSelection();
      const retry = failure && failure.sessionId === sid ? failure : null;
      if (!retry && (picker.error() || !available.length))
        return [
          {
            id: "detect",
            label: picker.error()
              ? t("操作失败，重新检测", "Operation failed. Retry")
              : t("重新检测内核", "Detect kernels"),
            note: picker.error(),
            run: () => {
              if (valid()) void picker.load(true);
            },
          },
        ];
      const locale=messages(s);
      const rows = available.map((k) => {
        const checked = s.sessionProvider() === brands[k.id].provider;
        const {ready,statusHint}=menuState(k,locale,picker.detecting());
        const manage=!checked && !ready;
        const note=checked?t('恢复原模型','Restore previous'):ready?t('可用','Ready'):statusHint;
        return {
          id: k.id,
          label: brands[k.id].name,
          description: messages(s).kernelDescription[k.id],
          keywords: [resolveMessages("en").kernelDescription[k.id], locale.kernelDescription[k.id]],
          icon: () => <KernelIcon id={k.id} size={14} />,
          checked,
          note,
          run: () => {
            if (!valid() || picker.busy()) return;
            if (manage) {
              close();
              picker.target.set(k.id);
              if (operation(k)) return;
              if (!k.installed) {
                if (k.install?.supported) void picker.manage(k, "install", "start");
              } else if (k.auth === "unknown") void picker.load("auth", k.id);
              else void autoLogin(picker, k);
              return;
            }
            if (sid) void picker.select(sid, { kernelId: checked ? null : k.id }, close);
            else if (!s.activeSessionId()) {
              chooseDraft(s, checked ? null : k.id);
              close();
            }
          },
        };
      });
      if (!retry) return rows;
      return [
        {
          id: "retry",
          label: t("切换失败，点击重试", "Switch failed. Retry"),
          note: picker.error(),
          run: () => {
            if (valid() && picker.failedSelection() === retry)
              void picker.select(sid, retry.choice, close, token);
          },
        },
        ...rows,
      ];
    },
  },
  configuration: { render: KernelSettings },
  composerEnd: (p) => (
    <Each of={[owner(p.store)]} key={(id) => id}>
      {() => <Picker store={p.store} Trigger={p.Trigger} />}
    </Each>
  ),
};
