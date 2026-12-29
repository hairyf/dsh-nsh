import { cleanup, computed, effect, linkedSignal, Scroll, signal, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { SettingsTrigger } from "../../../../client/app/features/providers/controls";
import { PaletteDialog } from "../../../../client/app/ui/palette";
import { buttonLabel, buttonLook, colors, Icon } from "../../../../client/components/gallery-ui";
import { botApi, keyOf, roster, type Team } from "../../bot/api";
import { Avatar, DsBotIcon } from "../../bot/app/avatar";
import { SupermeshIcon } from "../../supermesh/app/icon";
import { labels, scopeLabel, scopeName, type Controller, type Scope } from "../controller";

function group(scope: Scope) {
  return scope.kind === "room" ? "bot" : scope.kind;
}
type Filter = ReturnType<typeof group> | "all";

function ScopeDialog(p: { c: Controller; close: () => void }) {
  const { c } = p;
  const { store, t } = c;
  c.pickingScope.set(true);
  cleanup(() => c.pickingScope.set(false));
  const team = signal<Team>();
  const hasBots = computed(() => c.scopes().some((s) => group(s) === "bot"));
  effect(() => {
    if (!hasBots()) return;
    const device = store.deviceScope();
    let active = true;
    void botApi(store)
      .state()
      .then((result) => {
        if (active && device === store.deviceScope()) team.set(result);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  });
  const targets = computed(() => {
    const state = team();
    return new Map(
      state && hasBots() ? roster(state).map((target) => [keyOf(target), target]) : [],
    );
  });
  function Mark(props: { scope: Scope }) {
    const target = () => targets().get(props.scope.id);
    if (props.scope.kind === "supermesh") return <SupermeshIcon size={18} tint={colors.muted} />;
    if (group(props.scope) === "bot")
      return (
        <If when={target()} else={<DsBotIcon size={18} />}>
          {(bot) => (
            <View testID={"memory-scope-avatar-" + props.scope.id}>
              <Avatar target={bot()} team={team()} size={22} live={false} badge={false} />
            </View>
          )}
        </If>
      );
    return (
      <Icon
        name={props.scope.kind === "workspace" ? "folder" : "person"}
        size={18}
        tint={colors.muted}
      />
    );
  }
  const filters = computed<Filter[]>(() => {
    const scopes = c.scopes();
    const groups = (["workspace", "bot", "supermesh"] as const).filter((key) => {
      const count = scopes.filter((scope) => group(scope) === key).length;
      return count > 1 && count < scopes.length;
    });
    return ["all", ...groups];
  });
  const selected = linkedSignal<Filter>(() => {
    filters();
    return "all";
  });
  const titles = () => ({ ...labels(t), all: t("全部", "All") });
  function Filters() {
    return (
      <Scroll horizontal scrollbar={false} style={{ flexGrow: 0 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Each of={filters()} key={(key) => key}>
            {(key) => {
              const active = () => selected() === key();
              return (
                <BaseButton
                  testID={"memory-scope-filter-" + key()}
                  accessibilityLabel={titles()[key()]}
                  selected={active()}
                  onPress={() => selected.set(key())}
                  {...buttonLook("secondary", { selected: active })}
                >
                  <Text style={buttonLabel("secondary", { selected: active })}>
                    {titles()[key()]}
                  </Text>
                </BaseButton>
              );
            }}
          </Each>
        </View>
      </Scroll>
    );
  }
  const options = computed(() => {
    const scopes = c
      .scopes()
      .filter((scope) => selected() === "all" || group(scope) === selected());
    const priority = (scope: Scope) =>
      scope.kind === "personal"
        ? 0
        : scope.kind === "supermesh" && !filters().includes("supermesh")
          ? 1
          : 2;
    return scopes
      .sort((a, b) => priority(a) - priority(b))
      .map((scope) => ({
        id: scope.id,
        label: scopeName(scope, t) || labels(t)[scope.kind],
        keywords: [
          scopeLabel(scope, t),
          scope.name,
          titles()[group(scope)],
          ...(group(scope) === "bot" ? ["DS Bot"] : []),
        ],
        checked: c.scope() === scope.id,
        note:
          scope.kind === "room" || (scope.kind === "supermesh" && selected() === "all")
            ? labels(t)[scope.kind]
            : undefined,
        icon: () => (
          <View style={{ width: 22, height: 22, alignItems: "center", justifyContent: "center" }}>
            <Mark scope={scope} />
          </View>
        ),
      }));
  });
  return (
    <PaletteDialog
      kind="plugin:memory"
      zh={store.settings().lang === "zh-CN"}
      rows={options()}
      filters={filters().length > 1 ? Filters : undefined}
      select={(id) => {
        p.close();
        if (id !== c.scope() || !c.data()) c.select(id);
      }}
      close={p.close}
      loading={c.busy()}
      disabled={c.busy()}
      status={c.busy() ? t("加载中…", "Loading…") : c.scopeError()}
      retryID="memory-scope-retry"
      retry={() => void c.run("scopes")}
    />
  );
}

export function ScopePicker(p: { c: Controller }) {
  const { c } = p;
  const open = signal(false);
  const title = () =>
    c.selected() ? scopeLabel(c.selected()!, c.t) : c.t("记忆范围", "Memory scope");
  return (
    <>
      <BaseButton
        testID="memory-scope-trigger"
        accessibilityLabel={title()}
        disabled={c.busy() && !!c.data()}
        onPress={() => open.set(true)}
      >
        <SettingsTrigger title={title()} />
      </BaseButton>
      <If when={open()}>
        <ScopeDialog c={c} close={() => open.set(false)} />
      </If>
    </>
  );
}
