import { cleanup, openUrl, signal, Text, View } from "nsh";
import { Actions, Note, translator } from "../../../../client/app/pages/layout";
import { Button, colors, Spinner, toastTitle } from "../../../../client/components/gallery-ui";
import type { LibraryItemProps } from "../../../../client/inject/app-types";
import type { DshStore } from "../../../../client/shared/app-store";
import { createAccounts, type Accounts } from "../shared/accounts";
import type { AccountButton, ConnectorAccount } from "../shared/rpc";

// The library and the custom MCP editor share a single Host subscription.
const subscriptions = new WeakMap<DshStore, { scope: string; accounts: Accounts; users: number }>();

export function useAccounts(store: DshStore) {
  const { dshPid, dshVersion } = store.runtime();
  const scope = JSON.stringify([store.deviceScope(), dshPid, dshVersion]);
  const existing = subscriptions.get(store);
  const shared =
    existing?.scope === scope
      ? existing
      : {
          scope,
          accounts: createAccounts(store, async (url) => {
            if (!(await openUrl(url)).opened) throw Error("Cannot open authorization page");
          }),
          users: 0,
        };
  if (!shared.users) {
    subscriptions.set(store, shared);
    void shared.accounts.refresh();
  }
  shared.users++;
  cleanup(() => {
    if (--shared.users) return;
    if (subscriptions.get(store) === shared) subscriptions.delete(store);
    shared.accounts.dispose();
  });
  return shared.accounts;
}

export function McpAccount(p: LibraryItemProps) {
  const accounts = useAccounts(p.store);
  return (
    <AccountSection
      store={p.store}
      accounts={accounts}
      entry={accounts.items().find((item) => item.key === p.itemKey)}
    />
  );
}

export function AccountSection(p: {
  store: DshStore;
  accounts: Accounts;
  entry?: ConnectorAccount;
}) {
  const t = translator(p.store);
  const { accounts } = p;
  const { text } = accounts;
  const confirming = signal<{ entry: ConnectorAccount; button: AccountButton } | null>(null);
  const busy = () => !!p.entry && accounts.pending().includes(p.entry.key);
  const action = (button: AccountButton) => {
    if (!p.entry) return;
    if (button.confirm) confirming.set({ entry: p.entry, button });
    else void accounts.run(p.entry, button);
  };
  const ActionButton = (props: { button: AccountButton }) => (
    <Button
      testID={
        "connector-account-" +
        (props.button.command.kind === "start"
          ? props.button.command.operation
          : props.button.command.kind)
      }
      label={text(props.button.label)}
      variant={props.button.variant ?? "secondary"}
      disabled={busy()}
      onPress={() => action(props.button)}
    />
  );
  return (
    <View style={{ gap: 8 }}>
      <If
        when={accounts.failed()}
        else={
          <If
            when={p.entry}
            else={
              <If
                when={accounts.loading()}
                else={
                  <Note
                    text={t(
                      "此连接器暂未提供账号信息。",
                      "Account information is currently unavailable.",
                    )}
                  />
                }
              >
                <Spinner size={16} tint={colors.muted} />
              </If>
            }
          >
            {(entry) => (
              <>
                <Text style={toastTitle()}>{text(entry().copy.title)}</Text>
                <Note text={text(entry().display.status)} />
                <If when={entry().display.detail}>{(detail) => <Note text={text(detail())} />}</If>
                <Each of={entry().display.notes} key={(note) => text(note.text)}>
                  {(note) => (
                    <Actions>
                      <Note text={text(note().text)} />
                      <If when={note().button}>{(button) => <ActionButton button={button()} />}</If>
                    </Actions>
                  )}
                </Each>
                <If when={entry().display.failure}>
                  {(issue) => (
                    <Note
                      error
                      text={[text(issue().text), ...(issue().details ?? [])].join("\n")}
                    />
                  )}
                </If>
                <If
                  when={confirming()}
                  else={
                    <Actions>
                      <Each
                        of={entry().display.buttons}
                        key={(button) => JSON.stringify(button.command)}
                      >
                        {(button) => <ActionButton button={button()} />}
                      </Each>
                    </Actions>
                  }
                >
                  {(choice) => (
                    <>
                      <Text style={toastTitle()}>{text(choice().button.confirm!.title)}</Text>
                      <Note text={text(choice().button.confirm!.body)} />
                      <Actions>
                        <Button
                          label={t("取消", "Cancel")}
                          variant="secondary"
                          onPress={() => confirming.set(null)}
                        />
                        <Button
                          testID="connector-account-confirm"
                          label={text(choice().button.confirm!.label)}
                          onPress={() => {
                            const { entry, button } = choice();
                            confirming.set(null);
                            void accounts.run(entry, button);
                          }}
                        />
                      </Actions>
                    </>
                  )}
                </If>
                <Note text={text(entry().copy.hint)} />
              </>
            )}
          </If>
        }
      >
        <Note
          error
          text={t("无法读取连接器账号状态。", "Could not read connector account status.")}
        />
        <Actions>
          <Button
            testID="connector-account-retry"
            variant="secondary"
            label={t("重试", "Retry")}
            busy={accounts.loading()}
            onPress={() => void accounts.refresh()}
          />
        </Actions>
      </If>
    </View>
  );
}
