import { cleanup, signal, Text, View } from "nsh";
import { Dialog } from "../../../../../client/components/native/dialog";
import { modalEscape } from "../../../../../client/components/native/modal-escape";
import { Actions, Note } from "../../../../../client/app/pages/layout";
import {
  Button,
  backdrop,
  dialogCard,
  dialogTitle,
} from "../../../../../client/components/gallery-ui";
import type { ChatProps } from "../contracts";
import { Models, Thinking, Permissions } from "../selectors/bot-selectors";
import {
  currentModel,
  saveSelection,
  type Agent,
  type Selection,
  type Warning,
} from "../selectors/selector-data";

export function RunMode(p: { chat: ChatProps; disabled: boolean }) {
  const { t } = p.chat;
  const model = () => currentModel(p.chat.target, p.chat.team);
  const warning = signal<Warning | undefined>(undefined);
  let resolve: ((allow: boolean) => void) | undefined;
  let disposed = false;
  function close(allow: boolean) {
    resolve?.(allow);
    resolve = undefined;
    warning.set(undefined);
  }
  modalEscape(
    () => !!warning(),
    () => close(false),
  );
  cleanup(() => {
    disposed = true;
    resolve?.(false);
  });
  function ask(message: Warning) {
    return new Promise<boolean>((done) => {
      resolve = done;
      warning.set(message);
    });
  }
  async function select(kind: Selection, value: string, agent?: Agent) {
    const { scope, target, team, api } = p.chat;
    const active = () =>
      !disposed &&
      !p.disabled &&
      !p.chat.readOnly &&
      p.chat.scope === scope &&
      p.chat.target.id === target.id &&
      p.chat.target.kind === target.kind;
    if (!active() || resolve) return false;
    const saved = await saveSelection({ kind, value, agent, target, team, api, active, ask, t });
    if (saved && active()) p.chat.refresh();
    return saved;
  }
  return (
    <>
      <If when={p.chat.target.kind === "bot"}>
        <View style={{ gap: 6 }}>
          <Note text={t("模型", "Model")} />
          <Models
            team={p.chat.team}
            api={p.chat.api}
            t={t}
            refresh={p.chat.refresh}
            disabled={p.disabled}
            allEngines={p.chat.target.workMode !== "router"}
            value={model()}
            pick={(value, agent) => select("model", value, agent)}
          />
        </View>
        <View style={{ gap: 6 }}>
          <Note text={t("思考等级", "Thinking level")} />
          <Thinking
            team={p.chat.team}
            api={p.chat.api}
            t={t}
            refresh={p.chat.refresh}
            disabled={p.disabled}
            model={model()}
            value={p.chat.target.effort ?? ""}
            pick={(value) => select("effort", value)}
          />
        </View>
      </If>
      <View style={{ gap: 6 }}>
        <Note
          text={
            p.chat.target.kind === "room"
              ? t("群共享权限", "Shared permissions")
              : t("权限", "Permissions")
          }
        />
        <Permissions
          team={p.chat.team}
          api={p.chat.api}
          t={t}
          refresh={p.chat.refresh}
          disabled={p.disabled}
          room={p.chat.target.kind === "room"}
          value={p.chat.target.permission ?? ""}
          pick={(value) => select("permission", value)}
        />
      </View>
      <If when={!!warning()}>
        <Dialog
          open
          role="alertdialog"
          animation="fade"
          accessibilityLabel={warning()?.title ?? ""}
          backdropStyle={backdrop()}
          style={{ width: 380, maxWidth: "90%", margin: "auto" }}
          onOpenChange={(e) => {
            if (!e.open) close(false);
          }}
        >
          <View style={dialogCard()}>
            <Text style={dialogTitle()}>{warning()?.title}</Text>
            <Note text={warning()?.body ?? ""} />
            <Actions>
              <Button
                variant="ghost"
                testID="bot-selector-cancel"
                label={t("取消", "Cancel")}
                onPress={() => close(false)}
              />
              <Button
                variant="danger"
                disabled={p.disabled}
                testID="bot-selector-confirm"
                label={t("确认", "Confirm")}
                onPress={() => close(true)}
              />
            </Actions>
          </View>
        </Dialog>
      </If>
    </>
  );
}
