import { Image, signal, Text, View } from "nsh";
import { Button as NativeButton, Switch } from "nsh/base";
import { Actions, Note, translator } from "../../../../client/app/pages/layout";
import {
  LibraryCard,
  libraryCardButton,
  LibraryDialog,
  LibraryIcon,
  LibrarySection,
} from "../../../../client/app/pages/library-layout";
import {
  Button,
  switchLook,
  toastText,
  toastTitle,
} from "../../../../client/components/gallery-ui";
import type { AppPluginAdapter, LibrarySectionProps } from "@dsh-nsh/extensions";
import { connectors, installTarget, type Connector } from "../shared/catalog";
import { connectorsMeta } from "../meta";
import { AccountSection, McpAccount, useAccounts } from "./account";
import { images } from "./images";

function OfficialConnectors(p: LibrarySectionProps) {
  const { store } = p;
  const m = store.management;
  const t = translator(store);
  const accounts = useAccounts(store);
  const selected = signal<Connector | null>(null);
  const activation = signal<Connector | null>(null);
  const close = () => selected.set(null);
  const bundle = (item: Connector) =>
    m.bundles().find((row) => row.name === item.name && row.installed);
  const account = (item: Connector) =>
    accounts.items().find((entry) => entry.packageName === item.name);
  async function toggle(item: Connector, enabled: boolean) {
    const applied = await m.pluginChange("plugins/toggleBundle", { name: item.name, enabled });
    if (!applied || !enabled || !bundle(item)?.enabled) return;
    await accounts.refresh();
    const entry = account(item);
    if (
      !accounts.failed() &&
      !selected() &&
      entry?.display.phase === "disconnected" &&
      entry.copy.activation
    )
      activation.set(item);
  }
  const title = (item: Connector) => t(item.title[0], item.title[1]);
  const description = (item: Connector) => t(item.description[0], item.description[1]);
  const error = (item: Connector) => {
    if (m.incompatiblePlugins()[item.name])
      return t("与当前 DSH 版本不兼容", "Incompatible with this DSH version");
    const issue = bundle(item)?.error;
    return issue?.diagnostic || issue?.code;
  };
  function Install(pick: { item: Connector; detail?: boolean }) {
    const target = () => installTarget(pick.item, store.runtime().dshVersion);
    return (
      <Button
        testID={(pick.detail ? "connector-detail-install-" : "connector-install-") + pick.item.id}
        variant="secondary"
        label={t("安装", "Install")}
        accessibilityLabel={t("安装 ", "Install ") + title(pick.item)}
        disabled={!p.install || !target() || !!m.errors().plugins}
        busy={m.busy(target()?.installTarget?.spec ?? pick.item.name)}
        onPress={() => {
          const value = target();
          if (!p.install || !value || bundle(pick.item)) return;
          close();
          p.install(value);
        }}
      />
    );
  }
  function card(read: () => Connector) {
    const item = read();
    const installed = () => bundle(item);
    const enabled = () => !!installed()?.enabled;
    const summary = () => {
      if (error(item)) return error(item);
      if (!installed()) return description(item);
      if (!enabled()) return t("已停用", "Disabled");
      const state = account(item)?.display;
      if (accounts.failed()) return t("无法读取账号状态", "Account status unavailable");
      return accounts.text(state?.badge || state?.status) || description(item);
    };
    return (
      <LibraryCard id={"connector-card-" + item.id}>
        <NativeButton
          testID={"connector-item-" + item.id}
          accessibilityLabel={title(item)}
          {...libraryCardButton()}
          hoverStyle={{}}
          onPress={() => selected.set(item)}
        >
          <LibraryIcon>
            <Image
              src={images[item.id].icon}
              style={{ width: 32, height: 32, objectFit: "contain" }}
            />
          </LibraryIcon>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={{ ...toastTitle(), numberOfLines: 1 }}>{title(item)}</Text>
            <Text style={{ ...toastText(), numberOfLines: 1 }}>{summary()}</Text>
          </View>
        </NativeButton>
        <If when={installed()} else={<Install item={item} />}>
          <Switch
            testID={"connector-enabled-" + item.id}
            accessibilityLabel={t("启用 ", "Enable ") + title(item)}
            {...switchLook(enabled)}
            checked={enabled()}
            disabled={
              m.busy(item.name) ||
              !!installed()?.readOnlyReason ||
              !!error(item) ||
              !!m.errors().plugins
            }
            onChange={({ checked }) => void toggle(item, checked)}
          />
        </If>
      </LibraryCard>
    );
  }
  return (
    <>
      <LibrarySection
        id="official-connectors"
        title={t("官方连接器", "Official connectors")}
        t={t}
        actions={p.actions}
        single={p.single}
        items={[...connectors]}
        itemKey={(item) => item.id}
        render={card}
        footer={
          <If when={!!m.errors().plugins}>
            <Actions>
              <Note error text={t("无法读取连接器状态", "Could not load connector status")} />
              <Button
                label={t("重试", "Retry")}
                variant="secondary"
                busy={m.loading().plugins}
                onPress={() => void m.refresh("plugins")}
              />
            </Actions>
          </If>
        }
      />
      <If when={activation()}>
        {(item) => (
          <If
            when={
              bundle(item())?.enabled && account(item())?.display.phase === "disconnected"
                ? account(item())?.copy.activation
                : undefined
            }
          >
            {(copy) => (
              <LibraryDialog
                id="connector-activation"
                title={accounts.text(copy().title)}
                close={() => activation.set(null)}
                footer={
                  <Actions end>
                    <Button
                      label={t("稍后", "Later")}
                      variant="ghost"
                      onPress={() => activation.set(null)}
                    />
                    <Button
                      testID="connector-activate-now"
                      label={accounts.text(copy().connect)}
                      disabled={accounts.failed()}
                      onPress={() => {
                        const current = item();
                        const entry = account(current);
                        const button = entry?.display.buttons.find(
                          (action) =>
                            action.command.kind === "start" &&
                            action.command.operation === entry.display.connect?.operation &&
                            !action.confirm,
                        );
                        activation.set(null);
                        selected.set(current);
                        if (entry && button) void accounts.run(entry, button);
                      }}
                    />
                  </Actions>
                }
              >
                <Note text={accounts.text(copy().body)} />
              </LibraryDialog>
            )}
          </If>
        )}
      </If>
      <If when={selected()}>
        {(item) => (
          <LibraryDialog
            id="connector-detail"
            title={title(item())}
            close={close}
            footer={
              <Actions end>
                <Button
                  testID="connector-detail-close"
                  variant="secondary"
                  label={t("关闭", "Close")}
                  onPress={close}
                />
                <If when={!bundle(item())}>
                  <Install item={item()} detail />
                </If>
              </Actions>
            }
          >
            <Note text={description(item())} />
            <If
              when={bundle(item())}
              else={
                <>
                  <If when={!store.runtime().dshVersion}>
                    <Note
                      error
                      text={t(
                        "重新连接设备以获取 DSH 版本。",
                        "Reconnect to check the DSH version.",
                      )}
                    />
                  </If>
                  <Image
                    src={
                      store.settings().lang === "zh-CN"
                        ? images[item().id].zh
                        : images[item().id].en
                    }
                    style={{ width: "100%", aspectRatio: 16 / 9, objectFit: "contain" }}
                  />
                </>
              }
            >
              {(installed) => (
                <>
                  <Note text={[item().name, installed().version].filter(Boolean).join(" · ")} />
                  <If
                    when={error(item())}
                    else={
                      <If when={installed().enabled} else={<Note text={t("已停用", "Disabled")} />}>
                        <AccountSection store={store} accounts={accounts} entry={account(item())} />
                      </If>
                    }
                  >
                    {(message) => <Note error text={message()} />}
                  </If>
                </>
              )}
            </If>
          </LibraryDialog>
        )}
      </If>
    </>
  );
}

export const connectorsAppPlugin: AppPluginAdapter = {
  meta: connectorsMeta,
  mountPoints: ["app.library"],
  library: {
    page: "connectors",
    tab: { command: "mcp" },
    section: OfficialConnectors,
    itemExtras: McpAccount,
  },
};
