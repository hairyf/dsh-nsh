import { Actions } from "../../../../../client/app/pages/layout";
import { DialogNotice } from "../../../../../client/app/ui/notice-toast";
import { signal, Text, View } from "nsh";
import { Dialog } from "../../../../../client/components/native/dialog";
import {
  Button,
  backdrop,
  dialogCard,
  dialogTitle,
} from "../../../../../client/components/gallery-ui";
import type { Target, botApi } from "../../shared/api";
import type { Translate } from "../contracts";
export { dsBotSettings } from "./settings";
export function Management(p: {
  api: ReturnType<typeof botApi>;
  t: Translate;
  target: Target;
  openCopy: (id: string) => void;
  disabled: boolean;
  run: (change: () => Promise<unknown>) => void;
}) {
  const { t, api } = p;
  const confirm = signal(false);
  const label = () =>
    p.target.kind === "room" ? t("删除群组", "Delete group") : t("删除机器人", "Delete Bot");
  return (
    <Actions>
      <If when={p.target.kind === "bot" && !p.target.private}>
        <Button
          variant="secondary"
          label={t("复制机器人", "Duplicate Bot")}
          disabled={p.disabled}
          testID="bot-duplicate"
          onPress={() =>
            p.run(async () => {
              const copy = await api.duplicate(p.target.id);
              if (!copy?.id) throw Error(t("未返回机器人 ID", "Missing Bot ID"));
              p.openCopy(copy.id);
            })
          }
        />
      </If>
      <If when={!p.target.main}>
        <Button
          testID="bot-delete"
          variant="danger"
          disabled={p.disabled}
          label={label()}
          onPress={() => confirm.set(true)}
        />
        <If when={confirm()}>
          <Dialog
            open
            role="alertdialog"
            animation="fade"
            accessibilityLabel={label()}
            backdropStyle={backdrop()}
            style={{ width: 380, maxWidth: "90%", margin: "auto" }}
            onOpenChange={(e) => {
              if (!e.open) confirm.set(false);
            }}
          >
            <View style={dialogCard()}>
              <Text style={dialogTitle()}>
                {t("删除 " + p.target.name + "？", "Delete " + p.target.name + "?")}
              </Text>
              <Actions>
                <Button
                  variant="ghost"
                  testID="bot-cancel"
                  label={t("取消", "Cancel")}
                  onPress={() => confirm.set(false)}
                />
                <Button
                  variant="danger"
                  disabled={p.disabled}
                  testID="bot-confirm"
                  label={label()}
                  onPress={() => {
                    confirm.set(false);
                    if (!p.target.main) p.run(() => api.remove(p.target));
                  }}
                />
              </Actions>
            </View>
            <DialogNotice />
          </Dialog>
        </If>
      </If>
    </Actions>
  );
}
