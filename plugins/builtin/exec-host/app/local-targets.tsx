import { batch, cleanup, effect, signal, Text, untracked, View } from "nsh";
import { Button as BaseButton, Select } from "nsh/base";
import {
  backdrop, Button, colors, fieldLook, Icon, listboxPopup, listboxPopupStarting, optionClass, OptionRow,
} from "../../../../client/components/gallery-ui";
import { translator } from "../../../../client/app/pages/layout";
import { InlineError } from "../../../../client/app/ui/inline-error";
import { hostError } from "./host-error";
import type { DshStore } from "../../../../client/shared/app-store";
import type { RemoteHost } from "../../../../client/shared/domain-types";

export type LocalKind = "docker" | "wsl";
export type LocalTarget = { host: RemoteHost; running: boolean; detail: string };

export function listTargets(store: DshStore, kind: LocalKind) {
  return store.requestAsync<LocalTarget[]>("sshWorkspace/localTargets", { kind });
}

export function localKind(id: string): LocalKind | undefined {
  if (id.startsWith("docker:")) return "docker";
  if (id.startsWith("wsl:")) return "wsl";
}

export function LocalTargets(p: {
  store: DshStore;
  kind: LocalKind;
  busy: boolean;
  value: string;
  choose: (host?: RemoteHost) => void;
}) {
  const t = translator(p.store);
  const docker = p.kind === "docker";
  const targets = signal<LocalTarget[]>([]);
  const loading = signal(false);
  const problem = signal("");
  const title = docker ? t("容器", "Container") : t("WSL 发行版", "WSL distribution");
  const label = () => loading() ? t("正在查找…", "Discovering…")
    : targets().find((row) => row.host.id === p.value)?.host.name
      ?? (docker ? t("选择容器", "Select a container") : t("选择发行版", "Select a distribution"));
  const caption = () => ({ fontSize: 12, lineHeight: 18, color: colors.muted });
  let revision = 0;
  cleanup(() => { revision++; });
  async function refresh() {
    const mark = ++revision;
    const device = p.store.deviceScope();
    const current = () => mark === revision && device === p.store.deviceScope();
    batch(() => {
      targets.set([]);
      p.choose();
      problem.set("");
      loading.set(true);
    });
    try {
      const rows = await listTargets(p.store, p.kind);
      if (current()) targets.set(rows);
    } catch (error) {
      if (!current()) return;
      problem.set(error instanceof Error ? error.message : String(error));
    } finally {
      if (current()) loading.set(false);
    }
  }
  effect(() => {
    p.store.deviceScope();
    untracked(() => void refresh());
  });
  return (
    <View style={{ gap: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Text style={caption()}>{title}</Text>
        <Button
          testID="workspace-discover"
          variant="ghost"
          size="small"
          icon="reload"
          busy={loading()}
          disabled={p.busy || loading()}
          onPress={() => void refresh()}
          label={problem() ? t("重试", "Retry") : t("刷新", "Refresh")}
        />
      </View>
      <Select value={p.value || null} disabled={p.busy || !targets().length}
        accessibilityLabel={title} searchable={targets().length > 6}
        items={targets().map(({ host, running, detail }) => ({
          value: host.id, disabled: !running,
          title: [host.name, detail, running ? "" : t("未运行", "Not running")].filter(Boolean).join(" · "),
        }))}
        onChange={({ value }) => {
          if (p.busy) return;
          const row = targets().find(item => item.host.id === value);
          if (row?.running) p.choose(row.host);
        }}
        offset={4} margin={8} popupStyle={listboxPopup({ minWidth: 220 })}
        popupStartingStyle={listboxPopupStarting()} backdropStyle={backdrop()}
        itemClass={optionClass} renderItem={item => <OptionRow item={item} />}
        trigger={
          <BaseButton {...fieldLook({ style: { height: 40, gap: 8, paddingHorizontal: 12 } })}
            testID="workspace-target" accessibilityLabel={label()} disabled={p.busy || !targets().length}>
            <Text style={{ flex: 1, fontSize: 13, numberOfLines: 1, color: p.value ? colors.text : colors.muted }}>{label()}</Text>
            <Icon name="chevron-down" size={13} tint={colors.muted} />
          </BaseButton>
        } />
      <If when={!!problem()}>
        <InlineError
          testID="workspace-target-error"
          message={hostError(p.kind, problem(), t)}
          detail={problem()}
        />
      </If>
      <If when={!loading() && !problem() && !targets().length}>
        <Text style={caption()}>{docker ? t("未找到容器。", "No containers found.") : t("未找到发行版。", "No distributions found.")}</Text>
      </If>
      <If when={!!p.value}>
        <Text style={caption()}>{t("目标环境需要 Node.js 24 或更高版本。", "The target environment requires Node.js 24 or newer.")}</Text>
      </If>
    </View>
  );
}
