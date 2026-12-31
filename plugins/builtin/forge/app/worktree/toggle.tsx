import { cleanup, computed, platform, signal, Text, View, windowSize } from "nsh";
import { Button as BaseButton, Checkbox, Command, type CommandItem, Popover } from "nsh/base";
import {
  Button,
  buttonGlyph,
  buttonLabel,
  buttonLook,
  buttonSizes,
  checkboxLook,
  CheckboxMark,
  commandClasses,
  CommandEmpty,
  CommandHeading,
  CommandRow,
  dialogText,
  Icon,
  menuItemGlyph,
  menuItemLabel,
  menuItemLook,
  menuItemNote,
  menuSeparator,
  popoverLook,
  popupSurface,
  Spinner,
  Tip,
} from "../../../../../client/components/gallery-ui";
import { branchLabel, listedBases, LOCAL_REF_PREFIX, type Bases, type WorktreeBase } from "./model";
import { NameDialog } from "./name-dialog";
import type { WorktreeSource } from "./source";

function Branches(props: { source: WorktreeSource; close: () => void; name: () => void }) {
  const { source } = props;
  const { store, t } = source;
  const query = signal("");
  const listing = signal<Bases | null>(null);
  const failed = signal(false);
  const request = () => source.option()?.request;
  const selected = () => {
    const from = request()?.from;
    return from && !from.startsWith("refs/") ? LOCAL_REF_PREFIX + from : from;
  };
  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function read(text: string, delay = 0) {
    const sessionId = source.session();
    const id = ++generation;
    clearTimeout(timer);
    query.set(text);
    failed.set(false);
    timer = setTimeout(() => {
      void store
        .requestAsync<Bases>("dsh/rpc", {
          method: "worktreeUi/worktreeBases",
          args: { sessionId, query: text },
        })
        .then((value) => {
          if (generation === id) listing.set(value);
        })
        .catch(() => {
          if (generation !== id) return;
          listing.set(null);
          failed.set(true);
        });
    }, delay);
  }
  read("");
  cleanup(() => {
    generation++;
    clearTimeout(timer);
  });
  const items = computed(() => {
    const result: CommandItem[] = [];
    const all = listing();
    if (!all) return result;
    const bases = listedBases(all, query());
    const add = (branch: WorktreeBase, group: string | null) =>
      result.push({
        id: branch.ref,
        label: branch.name,
        checked: branch.ref === selected(),
        group,
      });
    if (bases.current) add(bases.current, null);
    for (const branch of bases.defaults) add(branch, null);
    for (const branch of bases.local) add(branch, t("bases.local"));
    for (const remote of bases.remotes) {
      const group =
        t("worktree.remoteGroup", { remote: remote.name }) +
        (remote.repository ? "   " + remote.repository : "");
      for (const branch of remote.branches) add(branch, group);
    }
    return result;
  });
  function pick(from: string) {
    const current = request();
    if (current && from !== selected()) void source.change({ ...current, from });
    props.close();
  }
  return (
    <Command
      items={items()}
      query={query()}
      onQueryChange={({ query }) => read(query, query ? 150 : 0)}
      filterable={false}
      autoFocus={platform.desktop}
      placeholder={t("bases.search")}
      accessibilityLabel={t("bases.search")}
      onCancel={props.close}
      onSelect={({ id }) => pick(id)}
      searchBarClass={commandClasses.searchBar}
      searchClass={commandClasses.search}
      listClass={commandClasses.list}
      listStyle={{ maxHeight: Math.min(300, windowSize().height * 0.37) }}
      groupClass={commandClasses.group}
      separator={false}
      itemClass={commandClasses.item}
      searchPrefix={<Icon name="search" {...menuItemGlyph()} />}
      searchSuffix={
        <If when={!listing() && !failed()}>
          <Spinner {...menuItemGlyph()} />
        </If>
      }
      empty={
        <CommandEmpty
          label={t(failed() ? "bases.failed" : listing() ? "bases.empty" : "bases.loading")}
        />
      }
      renderGroup={(group) => <CommandHeading group={group} />}
      renderItem={(entry) => (
        <CommandRow
          entry={entry}
          icon="merge"
          note={
            entry.group
              ? undefined
              : t(
                  entry.id === listing()?.current?.ref
                    ? "worktree.currentBranch"
                    : "worktree.remoteDefault",
                )
          }
        />
      )}
      footer={
        <View>
          <If when={failed()}>
            <Button
              label={t("bases.retry")}
              variant="secondary"
              size="small"
              onPress={() => read(query())}
            />
          </If>
          <View style={menuSeparator()} />
          <BaseButton
            testID="forge-worktree-naming"
            {...menuItemLook()}
            onPress={() => {
              props.close();
              props.name();
            }}
          >
            <Icon name={request()?.name ? "form" : "plus"} {...menuItemGlyph()} />
            <Text style={{ ...menuItemLabel(), flexShrink: 1 }}>
              {t(request()?.name ? "worktree.name.label" : "worktree.name.add")}
            </Text>
            <Text style={{ ...menuItemNote(), flexShrink: 1, numberOfLines: 1 }}>
              {request()?.name ?? t("worktree.name.auto")}
            </Text>
          </BaseButton>
        </View>
      }
    />
  );
}

export function WorktreeToggle(props: { source: WorktreeSource }) {
  const { source } = props;
  const { t, option, store } = source;
  const open = signal(false);
  const naming = signal(false);
  const request = () => option()?.request;
  const checked = () => !!request();
  const menu = () => checked() && !option()?.blocker;
  const held = () => !!option()?.held || store.sending();
  const disabled = () => held() || (!checked() && !!option()?.blocker);
  const hint = () => {
    const blocker = option()?.blocker;
    if (blocker === "read-only") return t("worktree.blocked.read-only");
    if (blocker === "outside-writable-root") return t("worktree.blocked.outside-writable-root");
    return t("worktree.hint");
  };
  const label = () => {
    const pending = request();
    if (pending)
      return pending.from
        ? t("worktree.base", { branch: branchLabel(pending.from) })
        : t("worktree.baseHead");
    const current = option()?.checkout;
    return (
      current?.branch ??
      (current?.commit
        ? t("worktree.detachedTip", { commit: current.commit })
        : t("worktree.detached"))
    );
  };
  const tip = () => {
    const name = request()?.name;
    const from = request()?.from;
    if (name)
      return from
        ? t("worktree.namedTip", { name, branch: branchLabel(from) })
        : t("worktree.namedTipHead", { name });
    const branch = option()?.checkout.branch;
    return !checked() && branch ? t("worktree.currentBranchTip", { branch }) : label();
  };
  function toggle(checked: boolean) {
    if (disabled()) return;
    open.set(false);
    const branch = option()?.checkout.branch;
    void source.change(
      checked ? { from: branch ? LOCAL_REF_PREFIX + branch : null, name: null } : null,
    );
  }
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "flex-end",
        gap: 2,
        minWidth: 0,
      }}
    >
      <View style={{ minWidth: 0, flexShrink: 1, maxWidth: request()?.name ? 280 : 200 }}>
        <Popover
          open={open()}
          onOpenChange={(e) => open.set(e.open)}
          placement="bottom"
          align="end"
          margin={12}
          offset={4}
          trigger={
            <BaseButton
              testID="forge-worktree-branch"
              disabled={menu() && held()}
              accessibilityLabel={tip()}
              tooltip={<Tip label={tip()} placement="bottom" delay={500} />}
              {...buttonLook("ghost", {
                selected: open,
                disabled: () => menu() && held(),
              })}
            >
              <If when={!menu()}>
                <Icon name="merge" {...buttonGlyph("ghost")} />
              </If>
              <If when={!!request()?.name && menu()}>
                <Text style={{ ...buttonLabel("ghost"), numberOfLines: 1, flexShrink: 1 }}>
                  {request()?.name}
                </Text>
              </If>
              <Text style={{ ...buttonLabel("ghost"), flexShrink: 100, numberOfLines: 1 }}>
                {!menu() && checked() ? tip() : (request()?.name ? "· " : "") + label()}
              </Text>
              <If when={menu()}>
                <Icon name={open() ? "chevron-up" : "chevron-down"} {...buttonGlyph("ghost")} />
              </If>
            </BaseButton>
          }
          popupStyle={
            menu()
              ? { ...popupSurface(), width: Math.min(360, windowSize().width - 24) }
              : { ...popoverLook({ compact: true }), maxWidth: windowSize().width - 24 }
          }
        >
          <If when={open()}>
            <If
              when={menu()}
              else={
                <Text style={dialogText()}>{tip() + (option()?.blocker ? "\n" + hint() : "")}</Text>
              }
            >
              <Branches
                source={source}
                close={() => open.set(false)}
                name={() => naming.set(true)}
              />
            </If>
          </If>
        </Popover>
      </View>
      <View tooltip={<Tip label={hint()} placement="bottom" delay={500} />}>
        <Checkbox
          testID="forge-worktree-toggle"
          disabled={disabled()}
          checked={checked()}
          onChange={({ checked }) => toggle(checked)}
          accessibilityLabel={t("worktree.label")}
          class="group"
          style={{
            height: buttonSizes.regular.height,
            paddingHorizontal: 8,
            flexDirection: "row",
            gap: 6,
            alignItems: "center",
          }}
          {...checkboxLook({ disabled })}
          indicator={<CheckboxMark mark={checked() ? "check" : null} />}
        >
          <Text style={dialogText()}>{t("worktree.label")}</Text>
        </Checkbox>
      </View>
      <If when={naming() && menu()}>
        <NameDialog
          request={request()!}
          prefix={option()!.prefix}
          submit={source.change}
          close={() => naming.set(false)}
          t={t}
        />
      </If>
    </View>
  );
}
