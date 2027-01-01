import { computed, linkedSignal, Scroll, signal, Text, View } from "nsh";
import { Progress } from "nsh/base";
import {
  Button,
  colors,
  Icon,
  Meter,
  progressLook,
  progressSweep,
} from "../../components/gallery-ui";
import { Choice } from "../../components/native/form";
import type { DshStore } from "../../shared/app-store";
import type {
  DownloadSettings,
  InstallSource,
  RuntimeInstallation,
} from "../../shared/domain-types";
import { engineRecovery, sourceTitle } from "../../shared/engine-recovery";
import {
  installingTool,
  packageProgress,
  stageLabel,
  startupAdvice,
  startupDetail,
  startupPercent,
  startupProgress,
  timedStep,
} from "../../shared/startup-detail";
import { Actions, Field, Note, translator } from "./layout";

const sources: InstallSource[] = ["auto", "npm", "npmmirror", "custom"];

export function DownloadSource(p: {
  store: DshStore;
  settings?: Partial<DownloadSettings>;
  labelled?: boolean;
  busy: boolean;
  save: (settings: DownloadSettings) => void;
}) {
  const t = translator(p.store);
  // Progress snapshots arrive continuously during a download. Link drafts to
  // the saved fields, so incoming byte counts cannot clear an edit.
  const saved = computed(() => p.settings?.installSource ?? "auto");
  const savedRegistry = computed(() => p.settings?.registry ?? "");
  const savedNode = computed(() => p.settings?.nodeMirror ?? "");
  const choice = linkedSignal(saved);
  const registry = linkedSignal(savedRegistry);
  const node = linkedSignal(savedNode);
  const invalid = signal(false);
  function valid(value: string) {
    try {
      const url = new URL(value);
      return (
        url.protocol === "https:" &&
        !!url.host &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash
      );
    } catch {
      return false;
    }
  }
  function apply() {
    if (!valid(registry().trim()) || !valid(node().trim())) {
      invalid.set(true);
      return;
    }
    p.save({ installSource: "custom", registry: registry().trim(), nodeMirror: node().trim() });
  }
  return (
    <View testID="runtime-source" style={{ gap: 10 }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
        <If when={p.labelled}>
          <Text style={{ flex: 1, color: colors.text, fontSize: 15 }}>
            {t("下载源", "Download source")}
          </Text>
        </If>
        <Choice
          settings
          label={t("下载源", "Download source")}
          value={choice()}
          items={sources.map((value) => ({ value, title: sourceTitle(value, t) }))}
          disabled={p.busy}
          change={(value) => {
            const selected = sources.find((s) => s === value);
            if (!selected) return;
            invalid.set(false);
            if (selected === "custom") choice.set(selected);
            else {
              choice.set(p.settings?.installSource ?? "auto");
              if (selected !== choice()) p.save({ installSource: selected });
            }
          }}
        />
      </View>
      <If when={choice() === "custom"}>
        <Field
          testID="runtime-registry"
          label={t("npm 仓库（pnpm 和 DSH）", "npm registry (pnpm and DSH)")}
          value={registry()}
          hint="https://registry.npmjs.org"
          change={(value) => {
            invalid.set(false);
            registry.set(value);
          }}
        />
        <Field
          testID="runtime-node-mirror"
          label={t("Node.js 分发地址", "Node.js distribution URL")}
          value={node()}
          hint="https://nodejs.org/dist"
          change={(value) => {
            invalid.set(false);
            node.set(value);
          }}
        />
        <If when={invalid()}>
          <Note
            error
            text={t(
              "请填写两个 HTTPS 地址，去掉凭据、查询参数与片段。",
              "Enter two HTTPS addresses without credentials, queries or fragments.",
            )}
          />
        </If>
        <Actions>
          <Button
            testID="runtime-apply"
            variant="secondary"
            label={t("应用下载源", "Apply source")}
            disabled={p.busy}
            onPress={apply}
          />
        </Actions>
      </If>
    </View>
  );
}

export function InstallProgress(p: { store: DshStore; testID: string }) {
  const step = p.store.progress;
  const t = translator(p.store);
  const percent = () => startupPercent(step());
  return (
    <View testID={p.testID} style={{ gap: 8 }}>
      <If when={percent() != null}>
        <Meter value={(percent() ?? 0) / 100} />
      </If>
      <Text style={{ color: colors.text, fontSize: 14, lineHeight: 20 }}>
        {startupProgress(step(), t, p.store.runtime().phase)}
      </Text>
    </View>
  );
}

function amount(bytes: number) {
  if (bytes < 1000) return bytes + " B";
  if (bytes < 1000000) return Number((bytes / 1000).toFixed(1)) + " KB";
  return Number((bytes / 1000000).toFixed(1)) + " MB";
}

function TransferProgress(p: { store: DshStore; info: RuntimeInstallation }) {
  const t = translator(p.store);
  const sweep = progressSweep();
  const step = p.store.progress;
  const ready = p.store.engineReady;
  const data = () => (installingTool(step()) ? undefined : p.info.transfer);
  const indeterminate = () => !ready() && !data()?.total;
  const percent = () => {
    if (ready()) return 100;
    const stats = data();
    return stats?.total ? Math.min(100, Math.floor((100 * stats.bytes) / stats.total)) : 0;
  };
  const detail = () => {
    const stats = data();
    if (stats)
      return (
        t("已下载 ", "Downloaded ") +
        amount(stats.bytes) +
        (stats.total ? " / " + amount(stats.total) : "")
      );
    const current = step();
    if (current && (timedStep(current) === "launch" || current.stage === "ready"))
      return stageLabel(current, t);
    return packageProgress(current, t) || sourceTitle(p.info.source, t);
  };
  const rate = () => {
    const speed = data()?.bytesPerSecond;
    if (speed) return amount(speed) + "/s";
    const seconds = step()?.elapsedSeconds;
    return seconds == null ? "" : t("已用时 " + seconds + " 秒", seconds + "s elapsed");
  };
  return (
    <View testID="runtime-progress" style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 20 }}>
        <View style={{ flex: 1 }}>
          <Progress
            value={percent()}
            indeterminate={indeterminate()}
            onLayout={sweep.onLayout}
            {...progressLook(percent, { indeterminate, sweep })}
          />
        </View>
        <If when={!indeterminate()}>
          <Text style={{ color: colors.text, fontSize: 14 }}>{percent() + "%"}</Text>
        </If>
      </View>
      <If when={!ready()}>
        <View
          style={{
            flexDirection: "row",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 8,
          }}
        >
          <Note text={detail()} />
          <Note text={rate()} />
        </View>
      </If>
    </View>
  );
}

const parts = ["node", "pnpm", "dsh"] as const;

export function RuntimeInstall(p: {
  store: DshStore;
  info: RuntimeInstallation;
  back?: () => void;
  offline?: () => void;
}) {
  const { store } = p;
  const t = translator(store);
  const ready = () => store.engineReady();
  const failure = () => !store.starting() && !ready() && store.startupFailure()?.message;
  const active = computed(() => parts.indexOf(p.info.component ?? "dsh"));
  const retry = () => store.ensureRuntime(store.startupFailure()?.safeMode ?? false);
  const engine = engineRecovery(store, retry);
  const title = () =>
    ready()
      ? t("运行环境已就绪", "Runtime ready")
      : failure()
        ? t("设置未完成", "Setup incomplete")
        : p.info.previousVersion
          ? t("正在升级 DSH", "Updating DSH")
          : t("正在准备运行环境", "Preparing runtime");
  const detail = () =>
    p.info.previousVersion
      ? "DSH " + p.info.previousVersion + " → " + p.info.version
      : p.info.existing
        ? t("正在补齐本机所需的运行工具。", "Installing missing runtime tools on this computer.")
        : t(
            "首次使用需要安装运行环境，完成后即可开始对话。",
            "Install the runtime to start your first conversation.",
          );
  const status = () => {
    if (failure()) return t("失败", "Failed");
    switch (store.progress()?.stage) {
      case "npm-source":
      case "metadata":
        return t("正在获取版本信息", "Checking versions");
      case "npm-resolve":
        return t("正在解析依赖", "Resolving dependencies");
      case "npm-verify":
      case "verify":
        return t("正在校验", "Verifying");
      case "extract":
        return t("正在解压", "Extracting");
      case "fallback":
        return t("正在切换下载源", "Changing source");
      case "npm":
        return t("正在安装", "Installing");
      case "start":
      case "ready":
      case "plugins":
      case "workspace":
      case "sessions":
      case "connect":
        return t("正在启动", "Starting");
      default:
        return p.info.source === "bundled" || store.progress()?.percent === 100
          ? t("正在安装", "Installing")
          : t("正在下载", "Downloading");
    }
  };
  return (
    <View style={{ flex: 1 }}>
      <If when={p.back && !ready()}>
        <View style={{ alignSelf: "flex-start", marginLeft: 12 }}>
          <Button
            testID="runtime-back"
            icon="back"
            variant="ghost"
            label={t("返回配置", "Back to setup")}
            onPress={() => p.back?.()}
          />
        </View>
      </If>
      <Scroll
        testID="runtime-install"
        style={{ flex: 1 }}
        keyboardShouldPersistTaps="handled"
        contentStyle={{
          flexGrow: 1,
          justifyContent: "center",
          paddingHorizontal: 24,
          paddingVertical: 24,
        }}
      >
        <View style={{ width: "100%", maxWidth: 500, alignSelf: "center", gap: 28 }}>
          <View style={{ gap: 8 }}>
            <Text style={{ color: colors.text, fontSize: 24, lineHeight: 32, fontWeight: "600" }}>
              {title()}
            </Text>
            <If when={!!p.info.previousVersion || (!failure() && !ready())}>
              <Note text={detail()} />
            </If>
          </View>
          <If when={!ready() && p.info.source !== "bundled"}>
            <DownloadSource
              labelled
              store={store}
              settings={p.info}
              busy={engine.pending() || store.runtime().phase === "starting"}
              save={(config) => void engine.switchSource(config.installSource, config)}
            />
          </If>
          <View style={{ gap: 16 }}>
            <Each of={parts}>
              {(id, index) => {
                const current = () => active() === index() && !ready();
                const done = () => ready() || index() < active();
                const label = () =>
                  id() === "node" ? "Node.js" : id() === "dsh" ? "DeepSeek Harness" : "pnpm";
                return (
                  <View
                    testID={"runtime-" + id()}
                    style={{ flexDirection: "row", alignItems: "center", gap: 6 }}
                  >
                    <Text style={{ flex: 1, color: colors.text, fontSize: 15, lineHeight: 22 }}>
                      {label()}
                    </Text>
                    <If when={done()}>
                      <Icon name="check" size={15} tint={colors.up} />
                    </If>
                    <Text
                      style={{
                        color: done()
                          ? colors.up
                          : current()
                            ? failure()
                              ? colors.danger
                              : colors.text
                            : colors.muted,
                        fontSize: 14,
                      }}
                    >
                      {done()
                        ? t("已就绪", "Ready")
                        : current()
                          ? status()
                          : t("等待中", "Waiting")}
                    </Text>
                  </View>
                );
              }}
            </Each>
          </View>
          <If when={!failure()}>
            <TransferProgress store={store} info={p.info} />
          </If>
          <If when={engine.error()}>
            <Note error text={engine.error()} />
          </If>
          <If when={failure()}>
            <View style={{ gap: 5 }}>
              <Note error text={startupAdvice(store.startupFailure()?.message ?? "", t)} />
              <Note text={startupDetail(store.startupFailure()?.message)} />
            </View>
          </If>
          <If when={failure()}>
            <Actions>
              <Button
                testID="runtime-retry"
                label={t("重试", "Retry")}
                disabled={engine.pending()}
                onPress={retry}
              />
              <If when={p.offline}>
                <Button
                  variant="ghost"
                  label={t("暂时离线使用", "Continue offline")}
                  onPress={() => p.offline?.()}
                />
              </If>
            </Actions>
          </If>
        </View>
      </Scroll>
    </View>
  );
}
