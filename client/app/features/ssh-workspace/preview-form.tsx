import { Text, View } from "nsh";
import { Input } from "nsh/base";
import { Button, colors, inputLook } from "../../../components/gallery-ui";
import { note, row, type DetailData } from "../workspace/parts";
import { previewTarget } from "./preview";

export function PreviewForm(p: {
  t: DetailData["t"];
  host?: string;
  value: string;
  busy: boolean;
  error: string;
  change: (value: string) => void;
  open: () => void;
}) {
  const { t } = p;
  const invalid = () => !!p.value.trim() && !previewTarget(p.value);
  const message = () =>
    !p.host
      ? t("请先重新连接工作区。", "Reconnect to the workspace first.")
      : invalid()
        ? t("请输入 1 到 65535 之间的端口号。", "Enter a port between 1 and 65535.")
        : p.error;
  const blocked = () => !p.host || !p.value.trim() || invalid() || p.busy;
  const submit = () => {
    if (!blocked()) p.open();
  };
  return (
    <View style={{ width: 340, maxWidth: "90%", gap: 10 }}>
      <View style={{ ...row, justifyContent: "space-between" }}>
        <Text style={{ fontSize: 15, fontWeight: "600", color: colors.text }}>
          {t("预览远程端口", "Preview remote port")}
        </Text>
        <If when={p.host}>
          <Text style={{ ...note(), flexShrink: 1, minWidth: 0, numberOfLines: 1 }}>{p.host}</Text>
        </If>
      </View>
      <View style={{ ...row, gap: 8, flexWrap: "wrap" }}>
        <View style={{ flex: 1, minWidth: 108 }}>
          <Input
            testID="ssh-preview-port"
            value={p.value}
            accessibilityLabel={t("远程端口", "Remote port")}
            placeholder="3000"
            autoCorrect={false}
            autoCapitalize="none"
            selectTextOnFocus
            disabled={p.busy}
            onChange={(e) => p.change(e.value)}
            onSubmit={submit}
            {...inputLook({ invalid })}
          />
        </View>
        <Button
          testID="ssh-preview-submit"
          label={t("打开预览", "Preview")}
          busy={p.busy}
          disabled={blocked() && !p.busy}
          onPress={submit}
        />
      </View>
      <If when={message()}>
        <Text
          testID="ssh-preview-error"
          style={{ ...note(), color: colors.danger, userSelect: "text" }}
        >
          {message()}
        </Text>
      </If>
    </View>
  );
}
