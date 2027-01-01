import { kernelFor, type KernelPicker } from "../shared/runtime";
import { LucideIcon } from "../../../../client/components/gallery-ui/toast-icons";
import { DialogNotice } from "../../../../client/app/ui/notice-toast";
import {
  platform,
  Clipboard,
  computed,
  effect,
  linkedSignal,
  openUrl,
  Scroll,
  signal,
  Text,
  View,
} from "nsh";
import { Dialog } from "../../../../client/components/native/dialog";
import { Button as NativeButton, Input, Progress } from "nsh/base";
import {
  alpha,
  backdrop,
  Badge,
  Button,
  buttonLook,
  buttonLabel,
  colors,
  dialogCard,
  dialogTitle,
  Icon,
  inputLook,
  Spinner,
} from "../../../../client/components/gallery-ui";
import type { DshStore } from "../../../../client/shared/app-store";
import { translator as translate, Note } from "../../../../client/app/pages/layout";
import { resolveMessages, type ClientMessages } from "./locales";
import { canUseKernel, KERNEL_META } from "../shared/constants";
import type { KernelInstallJobView } from "../shared/types";
import { isInstallActive, isLoginActive, type KernelStatus } from "../shared/picker";
import { KernelIcon } from "./icons";
import { operation, type Id } from "./settings";
const row = { flexDirection: "row", alignItems: "center", gap: 8 } as const;
const panel = () => ({
  padding: 12,
  gap: 10,
  borderRadius: 8,
  borderWidth: 1,
  borderColor: colors.border,
  backgroundColor: alpha(colors.text, 0.03),
});
function LoginAction(p: {
  testID: string;
  variant: "primary" | "secondary" | "ghost";
  label: string;
  compact: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  const options = {
    size: platform.desktop ? ("regular" as const) : ("small" as const),
    disabled: () => p.disabled,
    style: () => (p.compact ? { paddingHorizontal: platform.desktop ? 7 : 5 } : undefined),
  };
  const variant = () => p.variant;
  return (
    <NativeButton
      {...buttonLook(variant, options)}
      testID={p.testID}
      accessibilityLabel={p.label}
      disabled={p.disabled}
      onPress={p.onPress}
    >
      <Text style={buttonLabel(variant, options)}>{p.label}</Text>
    </NativeButton>
  );
}

// dsh-third-kernel/src/client/components/kernel-modal.tsx; signals consume the original derivations.
function isLoginUrl(raw: string | undefined): raw is string {
  if (!raw)
    return false
  try {
    const parsed = new URL(raw)
    // The host validates vendor domains and also accepts CLI loopback challenges.
    const loopback = parsed.hostname === 'localhost' || parsed.hostname === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(parsed.hostname)
    return !parsed.username && !parsed.password && parsed.protocol === (loopback ? 'http:' : 'https:')
  }
  catch {
    return false
  }
}

function isInstallingStage(stage: KernelInstallJobView['stage'] | undefined): boolean {
  return stage === 'starting' || stage === 'downloading' || stage === 'output' || stage === 'retrying' || stage === 'verifying'
}


export function modalState(kernel:KernelStatus,messages:ClientMessages,phase:'ready'|'loading'|'error'){
  const loginJob = kernel.loginJob
  const installing = isInstallActive(kernel)
  const loggingIn = isLoginActive(kernel)
  const checking = phase === 'loading'
  const failed = phase === 'error'
  const verified = !failed && !checking
  const unverified = kernel.installed && kernel.auth === 'unknown' && !canUseKernel(kernel)
  const networkError = unverified && kernel.authError === 'network'
  const showLoginView = !installing && kernel.installed && (loggingIn || (verified && kernel.auth !== 'ok' && !networkError))
  const ready = verified && !installing && !loggingIn && kernel.installed && canUseKernel(kernel)
  const chatgptDisabled = kernel.id === 'codex'
    && loginJob?.state === 'failed'
    && loginJob.method === 'device-code'
    && loginJob.error === 'auth-chatgpt-disabled'

  const title = showLoginView && !ready && (!unverified || loggingIn)
    ? messages.loginTitle(kernel.name)
    : kernel.installed ? kernel.name : messages.installTitle(kernel.name)

return {installing,loggingIn,unverified,networkError,showLoginView,ready,chatgptDisabled,title};}
export function loginState(kernel:KernelStatus,messages:ClientMessages){
  const loginJob = kernel.loginJob
  if (!loginJob || loginJob.state === 'idle')
    return null

  const loggingIn = isLoginActive(kernel)

  const apiKey = loginJob.method === 'api-key'
  const pending = loggingIn && !(apiKey && loginJob.state === 'waiting')
  const label = {
    'starting': messages.loggingInKernel(kernel.name),
    'waiting': apiKey ? messages.keyPrompt : messages.waitingDeviceAuth,
    'submitting': messages.submitting,
    'completed': messages.done,
    'failed': messages.loginFailed,
    'cancelled': messages.loginCancelled,
    'timed-out': messages.loginTimedOut,
  }[loginJob.state]

return {apiKey,pending,label};}
function progressState(job:KernelInstallJobView,messages:ClientMessages){
  const active = isInstallingStage(job.stage)
  const label = active && job.operation && job.operation !== 'install'
    ? messages.operationLabel[job.operation](KERNEL_META[job.kernelId].name)
    : messages.installStageText[job.stage]
  const hasDeterminate = typeof job.progress === 'number' && job.progress > 0 && job.progress <= 100
  const percent = hasDeterminate ? Math.round(job.progress!) : undefined

return {active,label,percent};}
function Track(p: { percent?: number; active: boolean; label: string }) {
  return (
    <Progress
      testID="kernel-track"
      accessibilityLabel={p.label}
      value={p.percent ?? 0}
      indeterminate={p.active && p.percent === undefined}
      trackStyle={{
        height: 6,
        borderRadius: 4,
        overflow: "hidden",
        backgroundColor: colors.border,
      }}
      indicatorStyle={{
        height: 6,
        borderRadius: 4,
        backgroundColor: colors.text,
        ...(p.active && p.percent === undefined ? { width: "40%" as const } : {}),
      }}
    />
  );
}
// Picker and dialog mount separately. Closing may precede the first login status.
type Pending = { generation: number; task: Promise<void> };
const loginStarts = new WeakMap<KernelStatus, Pending>();
// Codex has two methods; an inconclusive auth probe is not a request to sign in.
export async function autoLogin(picker: KernelPicker, kernel: KernelStatus) {
  const current = picker.kernels().find((k) => k.id === kernel.id);
  if (current && (current !== kernel || picker.detecting() || picker.detectFailed())) return;
  if (
    kernel.id !== "codex" &&
    kernel.auth === "missing" &&
    kernel.installed &&
    !isLoginActive(kernel) &&
    !isInstallActive(kernel)
  )
    await startPickerLogin(picker, kernel);
}

function startPickerLogin(picker: KernelPicker, item: KernelStatus) {
  const pending = loginStarts.get(item);
  const generation = picker.generation();
  if (pending?.generation === generation) return pending.task;
  const task = picker.manage(item, "auth", "login");
  loginStarts.set(item, { generation, task });
  return task.finally(() => {
    if (loginStarts.get(item)?.task === task) loginStarts.delete(item);
  });
}

export function messages(store: DshStore) {
  return resolveMessages(store.settings().lang);
}
export function InstallProgress(p: { store: DshStore; item: KernelStatus }) {
  const k=()=>p.item, job=()=>k().installJob;
  const progress=computed(()=>progressState(job()!,messages(p.store)));
  const percent=()=>progress().percent,stage=()=>progress().label,installing=()=>progress().active;
  return (
    <>
      <View style={row}>
        <If when={installing()}>
          <Spinner size={13} tint={colors.text} />
        </If>
        <Text
          style={{
            flex: 1,
            fontSize: 12,
            lineHeight: 16,
            fontWeight: "500",
            color: colors.text,
          }}
        >
          {stage()}
          {job()?.stage === "downloading" &&
          job()?.progressText &&
          !/npm|[\r\n]/i.test(job()?.progressText ?? "")
            ? ` (${job()?.progressText})`
            : ""}
        </Text>
        <If when={percent() !== undefined}>
          <Note text={`${percent()}%`} />
        </If>
      </View>
      <Track percent={percent()} active={installing()} label={stage()} />
      <If when={job()?.stage === "failed" && !!job()?.error}>
        <Note error text={installError(p.store, k())} />
      </If>
    </>
  );
}
export function installError(store: DshStore, k: KernelStatus) {
  const error = k.installJob?.error ?? "";
  return /^(Manifest|Download): /.test(error)
    ? messages(store).downloadFailure + " " + error
    : error;
}
export function KernelDialog(p: {
  store: DshStore;
  current: () => KernelStatus | undefined;
  sessionId?: string | null;
  activateDraft?: (id: Id) => void;
  uninstall?: { path: string; confirm: () => void };
  close: () => void;
}) {
  const picker = kernelFor(p.store),
    t = translate(p.store);
  const k = () => p.current()!;
  const active = computed(() => p.current() && operation(k()));
  const loginId = computed(() =>
    active() === "auth" ? p.current()?.loginJob?.loginId : undefined,
  );
  const code = linkedSignal(() => {
      void loginId();
      return "";
    }),
    message = signal("");
  const confirm = () => p.uninstall?.path;
  const busy = picker.busy;
  const login = () => p.current()?.loginJob;
  const state=computed(()=>modalState(k(),messages(p.store),picker.detecting()?'loading':picker.detectFailed()?'error':'ready'));
  const flow=computed(()=>loginState(k(),messages(p.store)));
  const apiKey=()=>flow()?.apiKey, chatgptDisabled=()=>state().chatgptDisabled;
  effect(() => {
    if (!active() || picker.busy()) return;
    const timer = setTimeout(() => {
      const job = active();
      if (job && p.current()) {
        explicit.set(false);
        request = { generation, task: picker.manage(k(), job, "status") };
      }
    }, 1500);
    return () => clearTimeout(timer);
  });
  const m = () => messages(p.store);
  const installing=()=>state().installing, logging=()=>state().loggingIn;
  const unverified=()=>state().unverified,network=()=>state().networkError,ready=()=>state().ready,showLogin=()=>state().showLoginView;
  const title=()=>confirm()?m().confirmUninstall(k().name):state().title;
  const job=()=>k().installJob;
  const pending=()=>!!flow()?.pending,loginLabel=()=>flow()?.label??'';
  const url=()=>{const href=login()?.url;return isLoginUrl(href)?href:undefined;};
  const copied = linkedSignal(() => {
    void loginId();
    return false;
  });
  const generation = picker.generation();
  const explicit = signal(false);
  async function notifyAction(task: Promise<void>) {
    const item = p.current();
    explicit.set(true);
    await task;
    if (item && picker.generation() === generation && picker.error()) {
      p.store.showNotice(
        item.name,
        t("内核操作失败，请重试。", "Kernel action failed. Please retry."),
        "error",
      );
    }
  }
  let request: Pending | undefined;
  function run(task: Promise<void>) {
    request = { generation, task: notifyAction(task) };
    return task;
  }
  let dismissed = false;
  function close() {
    if (dismissed) return;
    dismissed = true;
    if (!p.current() || picker.generation() !== generation) return;
    const id = k().id,
      expected = loginId(),
      pending = loginStarts.get(k()) ?? request;
    if (
      !installing() &&
      (logging() || pending) &&
      (!pending || pending.generation === generation)
    ) {
      const cancel = () => {
        if (picker.generation() !== generation) return;
        const latest = picker.kernels().find((item) => item.id === id);
        if (
          latest &&
          operation(latest) === "auth" &&
          latest.loginJob?.loginId &&
          (!expected || expected === latest.loginJob.loginId)
        )
          void picker.manage(latest, "auth", "cancel");
      };
      if (pending && picker.busy()) void pending.task.then(cancel);
      else cancel();
    }
    p.close();
  }
  const compactLogin = () =>
    showLogin() &&
    !logging() &&
    k().id === "codex" &&
    (!platform.desktop || p.store.settings().lang !== "zh-CN");
  async function openSignIn() {
    const href = url();
    if (!href) return;
    const result = await openUrl(href).catch(() => null);
    if (result?.opened || !p.current() || generation !== picker.generation() || href !== url())
      return;
    message.set(href);
    p.store.showNotice(
      k().name,
      t("无法打开登录页面。", "Could not open the sign-in page."),
      "error",
    );
  }
  function signIn() {
    const item = k();
    if (chatgptDisabled()) void run(picker.manage(item, "auth", "allow-chatgpt-login"));
    else
      void run(
        picker.manage(
          item,
          "auth",
          "login",
          item.id === "codex" ? { method: "device-code" } : undefined,
        ),
      );
  }
  function submit() {
    if (!loginId() || !code().trim() || busy()) return;
    void run(picker.manage(k(), "auth", "submit", { code: code().trim() }));
    code.set("");
  }
  function activate() {
    if (p.sessionId) {
      const task = picker.select(p.sessionId, { kernelId: k().id }, p.close);
      if (task) void notifyAction(task);
    } else if (!p.store.activeSessionId() && p.activateDraft) {
      p.activateDraft(k().id);
      p.close();
    }
  }
  return (
    <Dialog
      open
      animation="fade"
      accessibilityLabel={title()}
      backdropStyle={backdrop()}
      onOpenChange={({ open }) => {
        if (!open) close();
      }}
      style={{ margin: "auto", width: 380, maxWidth: "92%", maxHeight: "90%" }}
    >
      <View
        testID="kernel-dialog"
        style={{ ...dialogCard(), padding: 24, paddingTop: 22, gap: 20, maxHeight: "100%" }}
      >
        <View style={{ gap: 12 }}>
          <View style={row}>
            <If when={!!confirm()}>
              <LucideIcon name="triangle-alert" size={18} tint={colors.warn} />
            </If>
            <Text
              testID="kernel-title"
              style={{ ...dialogTitle(), fontSize: 16, lineHeight: 24, fontWeight: "500", flex: 1 }}
            >
              {title()}
            </Text>
            <NativeButton
              testID="kernel-x"
              accessibilityLabel={m().close}
              onPress={close}
              style={{
                width: 28,
                height: 28,
                alignItems: "center",
                justifyContent: "center",
                borderRadius: 6,
              }}
            >
              <Icon name="close" size={16} tint={colors.muted} />
            </NativeButton>
          </View>
          <Text
            testID="kernel-description"
            style={{ color: colors.text, fontSize: 14, lineHeight: 22 }}
          >
            {confirm() ? m().uninstallDescription : m().kernelDescription[k().id]}
          </Text>
        </View>
        <If when={!!confirm()}>
          <Scroll style={{ flexShrink: 1 }}>
            <Note text={confirm()!} />
          </Scroll>
        </If>
        <If when={!confirm()}>
          <Scroll style={{ flexShrink: 1 }} contentStyle={{ gap: 12, paddingVertical: 4 }}>
            <View testID="kernel-brand" style={{ ...row, gap: 12 }}>
              <View
                style={{
                  ...panel(),
                  padding: 0,
                  width: 36,
                  height: 36,
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: 12,
                }}
              >
                <KernelIcon id={k().id} size={18} />
              </View>
              <View style={{ ...row, flex: 1, flexWrap: "wrap", gap: 6 }}>
                <Text style={{ fontSize: 14, fontWeight: "600", color: colors.text }}>
                  {k().name}
                </Text>
                <If when={!!k().version}>
                  <View testID="kernel-version">
                    <Badge label={k().version!} />
                  </View>
                </If>
                <If when={picker.detecting()}>
                  <Note text={m().checking} />
                </If>
                <If when={ready()}>
                  <Badge label={m().ready} tone="up" />
                </If>
              </View>
            </View>
            <If when={!!message()}>
              <Note text={message()} />
            </If>
            <If when={!!picker.error()}>
              <Note error text={active() && !explicit() ? m().pollFailed : picker.error()} />
            </If>
            <If
              when={
                !!job() &&
                job()?.stage !== "idle" &&
                (installing() ||
                  (!showLogin() && (!job()?.operation || job()?.operation === "install")))
              }
            >
              <View testID="kernel-progress" style={{ ...panel(), gap: 8 }}>
                <InstallProgress store={p.store} item={k()} />
              </View>
            </If>
            <If when={!k().installed && k().install?.supported === false}>
              <Note text={m().installUnsupported} />
            </If>
            <If when={ready()}>
              <View style={{ ...row, flexWrap: "wrap" }}>
                <Note text={m().modelsCount(k().models.length)} />
                <Button
                  testID="kernel-refresh"
                  size="small"
                  variant="secondary"
                  label={m().refreshModels}
                  disabled={busy()}
                  onPress={() => void notifyAction(picker.refreshModels(k().id))}
                />
                <If when={k().auth === "ok"}>
                  <Button
                    size="small"
                    variant="secondary"
                    label={m().signOut}
                    disabled={busy()}
                    onPress={() => void notifyAction(picker.manage(k(), "auth", "logout"))}
                  />
                </If>
              </View>
            </If>
            <If when={network() && !active()}>
              <Note text={m().authNetworkError} />
            </If>
            <If when={showLogin() && !logging() && k().auth === "unknown"}>
              <Note text={ready() ? m().providerHint : m().authUnknown} />
            </If>
            <If when={showLogin() && !!loginLabel()}>
              <View style={panel()}>
                <View style={row}>
                  <If when={pending()}>
                    <Spinner size={13} tint={colors.text} />
                  </If>
                  <Text style={{ fontSize: 12, color: colors.text, flex: 1 }}>{loginLabel()}</Text>
                  <If when={login()?.state === "waiting" && !!url()}>
                    <Button
                      size="small"
                      variant="ghost"
                      label={m().openSignInPage}
                      onPress={() => void openSignIn()}
                    />
                  </If>
                </View>
                <If when={pending()}>
                  <Track active label={loginLabel()} />
                </If>
                <If when={login()?.state === "waiting" && !apiKey() && !!login()?.code}>
                  <View style={{ ...panel(), ...row, paddingVertical: 8 }}>
                    <Text
                      style={{
                        flex: 1,
                        color: colors.text,
                        fontWeight: "600",
                        letterSpacing: 1,
                        userSelect: "text",
                      }}
                    >
                      {login()?.code}
                    </Text>
                    <Button
                      size="small"
                      variant="secondary"
                      label={copied() ? m().copied : m().copyCode}
                      onPress={() =>
                        void Clipboard.writeText(login()!.code!).then(
                          () => copied.set(true),
                          () => copied.set(false),
                        )
                      }
                    />
                  </View>
                </If>
                <If when={login()?.state === "waiting" && login()?.acceptsCode}>
                  <View style={row}>
                    <Input
                      {...inputLook({ style: { flex: 1, minWidth: 0 } })}
                      testID="kernel-login-input"
                      masked
                      autoCapitalize="none"
                      autoCorrect={false}
                      value={code()}
                      placeholder={apiKey() ? "API Key" : m().codePlaceholder}
                      onChange={({ value }) => code.set(value)}
                      onSubmit={submit}
                    />
                    <Button
                      testID="kernel-submit"
                      size="small"
                      label={apiKey() ? m().keySubmit : m().submitCode}
                      disabled={busy() || !code().trim()}
                      onPress={submit}
                    />
                  </View>
                </If>
                <If when={!!login()?.error}>
                  <Note
                    error
                    text={
                      m().authErrors[login()?.error ?? ""] ??
                      m().authErrors["auth-failed"]
                    }
                  />
                </If>
              </View>
            </If>
          </Scroll>
        </If>
        <View
          testID="kernel-actions"
          style={{
            ...row,
            gap: 8,
            flexWrap: "wrap",
            justifyContent: "flex-end",
          }}
        >
          <If
            when={!!confirm()}
            else={
              <>
                <If when={installing()}>
                  <Button
                    size={platform.desktop ? "regular" : "small"}
                    testID="kernel-cancel"
                    variant="secondary"
                    label={
                      job()?.operation && job()?.operation !== "install"
                        ? m().cancel
                        : m().cancelInstall
                    }
                    disabled={busy()}
                    onPress={() => void notifyAction(picker.manage(k(), "install", "cancel"))}
                  />
                </If>
                <If when={!active() && (picker.detectFailed() || unverified())}>
                  <Button
                    size={platform.desktop ? "regular" : "small"}
                    label={m().redetect}
                    disabled={busy()}
                    onPress={() => {
                      explicit.set(false);
                      if (picker.detectFailed()) void picker.load(true);
                      else void picker.load("auth", k().id);
                    }}
                  />
                </If>
                <If when={!picker.detecting() && !picker.detectFailed() && !installing() && !k().installed}>
                  <Button
                    size={platform.desktop ? "regular" : "small"}
                    testID="kernel-install"
                    label={
                      ["failed", "cancelled"].includes(job()?.stage ?? "")
                        ? m().retry
                        : m().autoInstall
                    }
                    disabled={busy() || k().install?.supported === false}
                    onPress={() => void notifyAction(picker.manage(k(), "install", "start"))}
                  />
                </If>
                <If when={showLogin() && !logging()}>
                  <If when={k().id === "codex"}>
                    <LoginAction
                      compact={compactLogin()}
                      variant="ghost"
                      testID="kernel-api-key"
                      label={m().useApiKey}
                      disabled={busy()}
                      onPress={() =>
                        void run(picker.manage(k(), "auth", "login", { method: "api-key" }))
                      }
                    />
                  </If>
                  <LoginAction
                    compact={compactLogin()}
                    testID={k().id === "codex" ? "kernel-chatgpt" : "kernel-login"}
                    variant={ready() || unverified() ? "secondary" : "primary"}
                    disabled={busy()}
                    label={
                      chatgptDisabled()
                        ? m().allowChatgptLogin
                        : k().id === "codex"
                          ? m().chatgptLogin
                          : m().signInNow
                    }
                    onPress={signIn}
                  />
                </If>
                <If when={ready() && (!!p.sessionId || !!p.activateDraft)}>
                  <Button
                    size={platform.desktop ? "regular" : "small"}
                    testID="kernel-activate"
                    label={m().useInSession}
                    disabled={busy()}
                    onPress={activate}
                  />
                </If>
                <LoginAction
                  compact={compactLogin()}
                  testID="kernel-close"
                  variant={installing() ? "ghost" : "secondary"}
                  label={ready() ? m().done : m().close}
                  onPress={close}
                />
              </>
            }
          >
            <Button
              size={platform.desktop ? "regular" : "small"}
              variant="secondary"
              label={m().cancel}
              testID="kernel-uninstall-cancel"
              onPress={close}
            />
            <Button
              size={platform.desktop ? "regular" : "small"}
              label={m().uninstall}
              disabled={busy()}
              testID="kernel-uninstall-confirm"
              onPress={() => p.uninstall?.confirm()}
            />
          </If>
        </View>
      </View>
      <DialogNotice />
    </Dialog>
  );
}
