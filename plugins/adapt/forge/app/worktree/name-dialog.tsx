import { computed, platform, Scroll, signal, Storage, Text, View, windowSize } from "nsh";
import { Dialog } from "../../../../../client/components/native/dialog";
import { Button as BaseButton, Checkbox, Input } from "nsh/base";
import { DialogNotice } from "../../../../../client/app/ui/notice-toast";
import {
  backdrop,
  Button,
  buttonLabel,
  CheckboxMark,
  checkboxLook,
  dialogCard,
  dialogText,
  dialogTitle,
  Icon,
  iconButtonGlyph,
  iconButtonLook,
  inputLook,
  menuItemNote,
} from "../../../../../client/components/gallery-ui";
import { modalEscape } from "../../../../../client/components/native/modal-escape";
import type { WorktreeText, WorktreeUiKey } from "./locale";
import { branchLabel, branchNameProblem, type RequestResult, type WorktreeRequest } from "./model";

const prefixKey = "dsh.forge.worktreeNamePrefixed";

export function NameDialog(props: {
  request: WorktreeRequest;
  prefix: string;
  retry?: boolean;
  t: WorktreeText;
  submit: (next: WorktreeRequest) => Promise<RequestResult>;
  close: () => void;
}) {
  const { t, prefix, request, retry } = props;
  const value = signal(request.name ?? prefix);
  const refusal = signal<{ name: string; text: string } | null>(null);
  const busy = signal(false);
  const blank = () => !value() || value() === prefix;
  const prefixed = () => !!prefix && value().startsWith(prefix);
  const title = () => t(retry ? "nameDialog.retryTitle" : "nameDialog.title");
  const buttonSize = platform.desktop ? "large" : "small";
  const problem = computed(() => {
    const issue = blank() ? null : branchNameProblem(value());
    if (issue) return t(("branchName." + issue) as WorktreeUiKey);
    return refusal()?.name === value() ? refusal()?.text : null;
  });
  const hint = () => {
    if (blank() && prefixed()) return t("nameDialog.prefixOnly");
    return request.from
      ? t("nameDialog.hint", { branch: branchLabel(request.from) })
      : t("nameDialog.hintHead");
  };
  let edited = false;
  if (!request.name && prefix)
    void Storage.getItem(prefixKey)
      .then((choice) => {
        if (!edited && choice === "false") value.set("");
      })
      .catch(() => {});
  const edit = (name: string) => {
    edited = true;
    value.set(name);
  };
  const remember = (checked: boolean) =>
    void Storage.setItem(prefixKey, String(checked)).catch(() => {});
  async function send(name: string | null) {
    if (busy() || (name !== null && (problem() || blank()))) return;
    if (name !== null && prefix) remember(name.startsWith(prefix));
    busy.set(true);
    const result = await props.submit({ ...request, name });
    busy.set(false);
    if (result === "accepted") props.close();
    else if (name && result === "branch-exists")
      refusal.set({ name, text: t("branchName.exists", { name }) });
    else if (name && result === "invalid-name")
      refusal.set({ name, text: t("branchName.invalid") });
  }
  const submit = () => void send(value());
  modalEscape(() => true, props.close);
  return (
    <Dialog
      open
      animation="fade"
      accessibilityLabel={title()}
      backdropStyle={backdrop()}
      onOpenChange={({ open }) => {
        if (!open) props.close();
      }}
      style={{ margin: "auto", width: Math.min(380, windowSize().width - 48), maxHeight: "90%" }}
    >
      <View style={{ ...dialogCard(), padding: 24, paddingTop: 22, gap: 20, maxHeight: "100%" }}>
        <View
          style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}
        >
          <Text style={{ ...dialogTitle(), flexShrink: 1 }}>{title()}</Text>
          <BaseButton
            accessibilityLabel={t("nameDialog.close")}
            {...iconButtonLook()}
            onPress={props.close}
          >
            <Icon name="close" {...iconButtonGlyph()} />
          </BaseButton>
        </View>
        <Scroll
          style={{ flexShrink: 1 }}
          contentStyle={{ gap: 6 }}
          keyboardShouldPersistTaps="handled"
        >
          <Text style={dialogText()}>{t("nameDialog.field")}</Text>
          <Input
            testID="forge-worktree-name"
            autoFocus
            autoCapitalize="none"
            autoCorrect={false}
            accessibilityLabel={t("nameDialog.field")}
            value={value()}
            disabled={busy()}
            onChange={({ value }) => edit(value)}
            onSubmit={submit}
            {...inputLook({ invalid: () => !!problem(), disabled: busy })}
          />
          <Text
            role={problem() ? "alert" : undefined}
            style={{ ...(problem() ? buttonLabel("danger") : menuItemNote()), minHeight: 36 }}
          >
            {problem() ?? hint()}
          </Text>
          <If when={!!prefix}>
            <Checkbox
              testID="forge-worktree-prefix"
              checked={prefixed()}
              disabled={busy()}
              class="group"
              style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 20 }}
              onChange={({ checked }) => {
                edit(checked ? prefix + value() : value().slice(prefix.length));
                remember(checked);
              }}
              {...checkboxLook({ disabled: busy })}
              indicator={<CheckboxMark mark={prefixed() ? "check" : null} />}
            >
              <Text style={{ ...dialogText(), flexShrink: 1 }}>
                {t("nameDialog.prefix", { prefix })}
              </Text>
            </Checkbox>
          </If>
        </Scroll>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "flex-end",
            flexWrap: "wrap",
            gap: 8,
          }}
        >
          <If when={!!request.name && !retry}>
            <Button
              size={buttonSize}
              variant="secondary"
              label={t("nameDialog.auto")}
              disabled={busy()}
              onPress={() => void send(null)}
            />
            <View style={{ flex: 1 }} />
          </If>
          <Button
            size={buttonSize}
            variant="secondary"
            label={t("nameDialog.cancel")}
            onPress={props.close}
          />
          <Button
            testID="forge-worktree-confirm"
            size={buttonSize}
            label={t(retry ? "nameDialog.retry" : "nameDialog.confirm")}
            disabled={busy() || !!problem() || blank()}
            onPress={submit}
          />
        </View>
      </View>
      <DialogNotice />
    </Dialog>
  );
}
