import { cleanup, computed, effect, signal, Text, View, type ViewRef } from "nsh";
import { Button as BaseButton, Input, Tooltip } from "nsh/base";
import { Button, buttonLabel, Card, Caption, dialogText, Icon, iconButtonGlyph, iconButtonLook, inputLook, insetSurface, RowDivider, RowLabel, Spinner, Status, tooltipLook, tooltipText, type Tone } from "../../../../../client/components/gallery-ui";
import type { DshStore } from "../../../../../client/shared/app-store";
import { hostEditor } from "./editor";
import type { Forge } from "./hosts";

type Editor = ReturnType<typeof hostEditor>;

function HostButton(props: {
  icon: "reload" | "trash";
  label: string;
  kept?: string;
  disabled?: boolean;
  press: () => void;
}) {
  const open = signal(false);
  let timer: number | undefined;
  cleanup(() => clearTimeout(timer));
  effect(() => {
    if (!props.kept) open.set(false);
  });
  const look = iconButtonLook({ disabled: () => props.disabled || !!props.kept });
  function press() {
    if (!props.kept) return props.press();
    open.set(true);
    clearTimeout(timer);
    timer = setTimeout(() => open.set(false), 3000);
  }
  return (
    <BaseButton
      {...look}
      accessibilityLabel={props.label}
      disabled={props.disabled}
      hitSlop={6}
      tooltip={
        <Tooltip placement="bottom" delay={500} open={open()} onOpenChange={event => open.set(event.open)}>
          <View class={tooltipLook().class} style={{ maxWidth: 240 }}>
            <Text class={tooltipText} style={{ flexShrink: 1 }}>{props.kept ?? props.label}</Text>
          </View>
        </Tooltip>
      }
      onPress={press}
    >
      <Icon name={props.icon} {...iconButtonGlyph()} />
    </BaseButton>
  );
}

function HostRow(props: { editor: Editor; host: string; first: boolean }) {
  const { editor, host } = props;
  const { t, cli, product } = editor;
  const automatic = () => !editor.draft().includes(host);
  const staged = () => !automatic() && !editor.saved().includes(host);
  const status = () => staged() ? undefined : editor.statuses().get(host);
  const command = () => status()?.state === "unauthenticated" ? status()?.signIn?.command : undefined;
  const reason = () => {
    const checked = status();
    if (command() || !checked || checked.state === "ready") return null;
    if (checked.state === "tool-missing") return t(
      "未找到 " + cli + " 命令。请先安装 " + product + " CLI 并登录。",
      "The " + cli + " command was not found. Install " + product + " CLI and sign in first.",
    );
    return checked.message;
  };
  const state = computed((): { label: string; tone?: Tone } => {
    if (staged()) return { label: t("未保存", "Not saved"), tone: "neutral" };
    switch (status()?.state) {
      case "ready": return { label: t("已登录", "Signed in"), tone: "up" };
      case "unauthenticated": return { label: t("未登录", "Not signed in"), tone: "warn" };
      case "unavailable":
      case "tool-missing": return { label: t("无法检查", "Can't check"), tone: "danger" };
      default: return { label: t("检查中…", "Checking…") };
    }
  });
  function kept() {
    if (automatic()) return t(
      "已用 " + cli + " 登录，自动加入。在终端退出登录后会从这里移除。",
      "Added because " + cli + " is signed in to it. It leaves this list after you sign out in a terminal.",
    );
    if (editor.draft().length === 1) return t("至少保留一个主机", "Keep at least one host");
  }
  return (
    <View testID={"forge-host-" + host} style={{ padding: 8, paddingLeft: 12 }}>
      <RowDivider show={!props.first} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 24 }}>
        <RowLabel label={host} />
        <If when={state().tone} else={<Spinner {...iconButtonGlyph()} />}>
          <Status tone={state().tone} label={state().label} />
        </If>
        <HostButton icon="trash" label={t("移除 ", "Remove ") + host} disabled={editor.disabled()}
          kept={kept()} press={() => editor.remove(host)} />
      </View>
      <If when={command()}>
        <View style={{ ...insetSurface(), flexDirection: "row", gap: 8, alignItems: "flex-start", marginTop: 6, marginRight: 34, marginBottom: 2,
          padding: 4, paddingLeft: 10 }}>
          <Text style={{ ...dialogText(), flex: 1, minWidth: 0, paddingVertical: 5 }}>{command()}</Text>
          <Button variant="ghost" size="small" label={t("复制", "Copy")}
            accessibilityLabel={t("复制登录命令", "Copy sign-in command")} onPress={() => void editor.copy(command()!)} />
        </View>
      </If>
      <If when={reason()}>
        <Text style={{ ...dialogText(), marginTop: 4, marginRight: 34, marginBottom: 2 }}>{reason()}</Text>
      </If>
    </View>
  );
}

export function HostForm(props: { store: DshStore; forge: Forge }) {
  const editor = hostEditor(props.store, props.forge);
  const { t, cli, noun } = editor;
  const description = signal<ViewRef | null>(null);
  const input = inputLook({ invalid: () => !!editor.problem(), disabled: editor.disabled,
    style: { flex: 1, minWidth: 0 } });
  const saveLabel = () => editor.saving() ? t("保存中…", "Saving…") : t("保存", "Save");
  return (
    <If when={editor.info()} else={
      <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
        <If when={editor.loading()} else={
          <>
            <Text style={{ ...dialogText(), flex: 1 }}>{t("主机设置不可用。", "Host settings are unavailable.")}</Text>
            <Button size="small" variant="secondary" label={t("重试", "Retry")} onPress={() => void editor.refresh()} />
          </>
        }><Spinner {...iconButtonGlyph()} /></If>
      </View>
    }>
      <If when={!editor.info()?.writable}>
        <Caption label={t("此部署以只读方式保存设置。", "This deployment stores settings read-only.")} />
      </If>
      <View style={{ paddingVertical: 12, gap: 6 }}>
        <View style={{ flexDirection: "row", gap: 8, alignItems: "center", paddingRight: 8 }}>
          <RowLabel label={t("主机", "Hosts")} strong />
          <HostButton icon="reload" label={t("重新检查登录状态", "Check sign-in again")} press={editor.recheck} />
        </View>
        <Card flush>
          <Each of={[...editor.draft(), ...editor.automatic()]} key={host => host}>
            {(host, index) => <HostRow editor={editor} host={host()} first={index() === 0} />}
          </Each>
        </Card>
        <View style={{ flexDirection: "row", gap: 8, marginTop: 2, alignItems: "center" }}>
          <Input {...input} testID="forge-host-input" placeholder={editor.example} accessibilityLabel={t("要添加的主机", "Host to add")}
            accessibilityDescribedBy={description()} value={editor.text()} onChange={({ value }) => editor.edit(value)}
            onSubmit={editor.add} autoCapitalize="none" autoCorrect={false} disabled={editor.disabled()} />
          <Button testID="forge-host-add" variant="secondary" label={t("添加", "Add")}
            disabled={editor.disabled() || !editor.text().trim()} onPress={editor.add} />
        </View>
        <Text ref={description.set} role={editor.problem() ? "alert" : undefined}
          style={editor.problem() ? buttonLabel("danger") : dialogText()}>
          {editor.problem() || t(
            "这些主机上的 " + noun + " 链接和 Git 远端会被识别。添加主机后，在终端用 " + cli + " 登录。",
            noun + " links and Git remotes on these hosts are recognized. After adding a host, sign in to it with " + cli + " in a terminal.",
          )}
        </Text>
      </View>
      <View style={{ flexDirection: "row", gap: 8, alignItems: "center", paddingTop: 16 }}>
        <If when={editor.failed()}>
          <Text role="alert" style={{ ...buttonLabel("danger"), flex: 1 }}>
            {t("此部署未接受这些值，已保留以便修改。", "The deployment did not accept these values. They were left for you to correct.")}
          </Text>
        </If>
        <Button testID="forge-host-save" label={saveLabel()}
          disabled={editor.disabled() || !editor.dirty()} onPress={() => void editor.save()} />
      </View>
    </If>
  );
}
