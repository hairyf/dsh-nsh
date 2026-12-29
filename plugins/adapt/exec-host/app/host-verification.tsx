import { Scroll, signal, Text, View } from "nsh";
import { Dialog } from "../../../../client/components/native/dialog";
import { modalEscape } from "../../../../client/components/native/modal-escape";
import {
  backdrop,
  Button,
  dialogCard,
  dialogText,
  dialogTitle,
} from "../../../../client/components/gallery-ui";
import { sshAddress } from "../../../../client/app/pages/devices/ssh-hosts";
import { translator } from "../../../../client/app/pages/layout";
import { connectRemote, hostChallenge } from "../../../../client/app/features/ssh-workspace/rpc";
import type { DshStore } from "../../../../client/shared/app-store";
import type { RemoteHost } from "../../../../client/shared/domain-types";

type Challenge = {
  address: string;
  algorithm: string;
  fingerprint: string;
  finish: (ok: boolean) => void;
};

// Bind the decision to this attempt. Never carry trust across hosts, dialogs or retries.
export function createHostVerification(store: DshStore) {
  const t = translator(store);
  const pending = signal<Challenge | null>(null);
  const cancel = () => pending()?.finish(false);
  async function open(
    host: RemoteHost,
    path: string,
    browse: boolean,
    password: string | undefined,
    stale: () => boolean,
  ) {
    const device = store.deviceScope();
    const changed = () => stale() || store.deviceScope() !== device;
    try {
      return await connectRemote(store, host, path, browse, password);
    } catch (error) {
      const key = error instanceof Error && hostChallenge(error.message);
      if (!key || pending()) throw error;
      if (changed()) return;
      const [, algorithm, fingerprint] = key;
      const address = host.id.startsWith("config:")
        ? host.address
        : sshAddress(host.username, host.address, host.port);
      const approved = await new Promise<boolean>((finish) =>
        pending.set({ address, algorithm, fingerprint, finish }),
      );
      pending.set(null);
      if (!approved || changed()) return;
      return connectRemote(store, host, path, browse, password, fingerprint);
    }
  }
  function Prompt() {
    const title = t("核对 SSH 主机指纹", "Verify SSH host fingerprint");
    modalEscape(() => !!pending(), cancel);
    return (
      <If when={pending()}>
        {(request) => (
          <Dialog
            open
            animation="fade"
            closeOnSwipe={false}
            accessibilityLabel={title}
            backdropStyle={backdrop()}
            onOpenChange={({ open }) => {
              if (!open) cancel();
            }}
            style={{ margin: "auto", width: 500, maxWidth: "94%", maxHeight: "90%" }}
          >
            <View testID="ssh-verify-host" style={{ ...dialogCard(), gap: 12, maxHeight: "100%" }}>
              <Text style={dialogTitle()}>{title}</Text>
              <Scroll style={{ flexShrink: 1, minHeight: 0 }} contentStyle={{ gap: 8 }}>
                <Text style={{ ...dialogText(), userSelect: "text" }}>
                  {request().address + " · " + request().algorithm}
                </Text>
                <Text style={{ ...dialogText(), fontFamily: "monospace", userSelect: "text" }}>
                  {request().fingerprint}
                </Text>
                <Text style={dialogText()}>
                  {t(
                    "请与服务器管理员核对指纹。信任后将保存到本机。",
                    "Check this fingerprint with the server administrator before saving it on this device.",
                  )}
                </Text>
              </Scroll>
              <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
                <Button
                  testID="ssh-reject-host"
                  variant="secondary"
                  label={t("取消", "Cancel")}
                  onPress={cancel}
                />
                <Button
                  testID="ssh-trust-host"
                  label={t("信任并连接", "Trust and connect")}
                  onPress={() => request().finish(true)}
                />
              </View>
            </View>
          </Dialog>
        )}
      </If>
    );
  }
  return { open, cancel, Prompt };
}
