import { cleanup, lifecycle, linkedSignal, signal } from "nsh";
import { Input } from "nsh/base";
import { Actions, Note } from "../../../../../client/app/pages/layout";
import { Button, Card, inputLook } from "../../../../../client/components/gallery-ui";
import type { SecretRequest } from "../../notice/connection";
import type { PendingProps } from "./reply-pending";

export function secretKey(request: SecretRequest) {
  return JSON.stringify([request.id, request.kind]);
}

export function SecretCard(p: { chat: PendingProps; request: SecretRequest; botName?: string }) {
  const { t } = p.chat;
  const value = linkedSignal(() => {
    lifecycle();
    void p.chat.readOnly;
    return "";
  });
  const busy = signal(false);
  const failed = signal(false);
  const allow = p.request.kind === "allow";
  const replace = p.request.kind === "replace";
  const name = () => p.request.name?.trim() ?? "";
  const scope = () => [p.request.scope].flat().filter(Boolean).join(", ");
  const title = () => {
    const bot = p.botName || t("机器人", "Bot");
    if (allow)
      return t("允许" + bot + "使用 " + name() + "？", "Let " + bot + " use " + name() + "?");
    if (replace) return t("更新已有密钥", "Update existing secret");
    return t(bot + " 需要密钥", bot + " needs a key");
  };
  let disposed = false;
  const disabled = () => disposed || p.chat.readOnly || busy() || p.request.status !== "pending";
  const invalid = () => disabled() || (allow ? !name() : !value().trim());
  cleanup(() => {
    disposed = true;
    value.set("");
  });

  async function submit(cancel: boolean) {
    if (cancel ? disabled() : invalid()) return;
    const requestId = p.request.id;
    const next = value();
    value.set("");
    busy.set(true);
    failed.set(false);
    try {
      const result =
        cancel || allow
          ? await p.chat.api.call(cancel ? "secret-cancel" : "secret-allow", { requestId })
          : await p.chat.api.call("secret-set", {
              requestId,
              value: next,
              ...(p.request.kind ? { expectedKind: p.request.kind } : {}),
            });
      if (result === false) throw Error("Request rejected");
    } catch {
      if (disposed) return;
      failed.set(true);
      busy.set(false);
    } finally {
      if (!disposed) p.chat.refresh();
    }
  }

  return (
    <Card title={title()}>
      <If when={!allow && !!name()}>
        <Note text={name()} />
      </If>
      <If when={!!p.request.purpose}>
        <Note text={p.request.purpose!} />
      </If>
      <If when={(allow || replace) && !!scope()}>
        <Note text={scope()} />
      </If>
      <If when={!allow && !p.chat.readOnly}>
        <Input
          {...inputLook()}
          testID={"bot-secret-value-" + p.request.id}
          accessibilityLabel={name() || title()}
          placeholder={replace ? t("输入新密钥", "Enter new value") : t("输入密钥", "Enter value")}
          masked
          autoCapitalize="none"
          autoCorrect={false}
          readonly={busy()}
          value={value()}
          onChange={(event) => value.set(event.value)}
        />
      </If>
      <If when={failed()}>
        <Note error text={t("处理失败，请重试。", "Request failed. Try again.")} />
      </If>
      <Actions end>
        <Button
          variant="secondary"
          label={t("取消", "Cancel")}
          disabled={disabled()}
          testID={"bot-secret-cancel-" + p.request.id}
          onPress={() => submit(true)}
        />
        <Button
          variant="primary"
          disabled={invalid()}
          testID={"bot-secret-submit-" + p.request.id}
          label={allow ? t("允许", "Allow") : replace ? t("更新", "Update") : t("保存", "Save")}
          onPress={() => submit(false)}
        />
      </Actions>
    </Card>
  );
}
