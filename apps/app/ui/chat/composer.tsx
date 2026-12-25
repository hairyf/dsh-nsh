import { computed, keyboardFrame, platform, safeAreaInsets, signal, Text, View, windowSize, type InputRef } from "nsh";
import { Input, Menu, MenuItem } from "nsh/base";
import {
  alpha, colors, focusRing, Icon, menuItemGlyph, menuItemLabel, menuItemLook, menuPopup,
  Press, pressFade, roundButtonLook, Spinner, Tip, type IconName,
} from "../../../../components/gallery-ui/index";
import type { DshStore } from "../../../../shared/app-store";
import { FileGlyph } from "../detail/file-tree";
import { ComposerDock, dockSurface } from "./composer-dock";
import { chrome } from "../../config/layout";
import { dictation, stopVoice } from "../../../../shared/voice";
import { composerSuggestions, Suggestions } from "./composer-suggestions";
import { composerFiles, DraftFiles } from "./composer-files";

interface ComposerProps {
  store: DshStore;
  compact: boolean;
  onOpenPage: (cmd: string) => void;
}

function ToolItem(props: { icon: IconName; title: string; selected?: boolean; onSelect: () => void }) {
  return (
    <MenuItem onSelect={props.onSelect} {...menuItemLook()}>
      <Icon name={props.icon} {...menuItemGlyph()} />
      <Text style={menuItemLabel()}>{props.title}</Text>
      <If when={props.selected}><Icon name="check" size={14} tint={colors.text} /></If>
    </MenuItem>
  );
}

export function Composer(props: ComposerProps) {
  const { store } = props;
  const insets = safeAreaInsets();
  const zh = () => store.settings().lang === "zh-CN";
  const chat = store.transcript;
  const codeQuote=computed(()=>/^([^\n]+)#L(\d+(?:-\d+)?)\n/.exec(store.quotedText() ?? ""));
  const plusOpen = signal(false);
  const expanded = signal(false);
  const width = signal(0);
  const content = signal({ width: 0, height: 22 });
  let input: InputRef | undefined;

  // Compare against the *closed* text box even when the keys move below it.
  // Otherwise a line that just fits the expanded editor makes it oscillate.
  const stacked = computed(() => expanded() || (!!store.draft() && (
    content().height > 25 || (width() > 0 && content().width > width() - 146) || store.draft().includes("\n")
  )));
  const editorHeight = () => {
    const room = windowSize().height - keyboardFrame().height;
    if (expanded()) return Math.max(44, Math.min(440, room * 0.53));
    if (!stacked()) return 36;
    return 14 + Math.max(22, Math.min(6 * 22, room * 0.4, content().height));
  };
  const files = composerFiles(store, () => input);
  const empty = () => !store.draft().trim() && !store.draftImages().length;
  const stop = () => chat().running && empty();
  const acp = () => chat().backend.startsWith("acp:");
  const busy = () => files.loading() || (!acp() && (!store.runtime().connected || store.starting())) || store.sending() || store.syncing() || !!store.syncError();
  const disabled = () => busy() || (empty() && !stop());
  const hint = () => {
    if (acp()) return zh() ? `发送给 ${chat().backend}（单轮）` : `Message ${chat().backend} (single turn)`;
    if (!store.runtime().connected) return zh() ? "连接引擎后即可发送" : "Connect to the engine to send";
    if (chat().questions.length || chat().approvals.length) return zh() ? "等你回应…" : "Waiting for your response…";
    if (chat().running) return zh() ? "可直接插话…" : "Send a follow-up…";
    return zh() ? "给 DSH 发消息…" : "Message DSH…";
  };
  const submit = (value: string) => {
    if (busy() || (!value.trim() && !store.draftImages().length)) return;
    stopVoice();
    input?.commitComposition();
    if (platform.desktop && value.trim() === "/side") {
      store.draft.set("");
      props.onOpenPage("side");
      return;
    }
    if (store.draftImages().length) store.submit(value.trim(), undefined, true);
    else store.sendPrompt(value, undefined, (cmd) => props.onOpenPage(cmd));
    if (!store.draft()) expanded.set(false);
  };
  const suggestions = composerSuggestions(store, () => input, submit, busy);
  const mic = dictation(store, () => suggestions.composing() || store.sending(), text => {
    input?.focus();
    input?.insertText(text);
  });
  const pressSend = () => {
    if (disabled()) return;
    if (!stop()) return submit(store.draft());
    const sessionId = store.activeSessionId();
    if (sessionId && store.call("sessions/cancel", { sessionId })) store.refreshActiveTranscript();
  };

  return (
    <View style={{ paddingHorizontal: props.compact ? 12 : 24, paddingTop: 6,
      paddingBottom: (props.compact ? 8 : 16) + (keyboardFrame().height ? 0 : insets().bottom) }}>
      <View style={{ width: "100%", maxWidth: 820, alignSelf: "center", gap: 6 }}>
        <ComposerDock store={store} onOpenPage={props.onOpenPage} />
        <View style={{ ...dockSurface(), padding: 6 }}>
          <DraftFiles store={store} />
          <If when={mic.active()}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 8 }}>
              <Text style={{ flex: 1, numberOfLines: 2, color: colors.muted }}>{mic.preview() || (mic.phase() === "listening" ? (zh() ? "正在听…" : "Listening…") : "…")}</Text>
              <Press hitSlop={6} accessibilityLabel={zh() ? "取消听写" : "Cancel dictation"} onPress={mic.cancel}>
                <Icon name="close" size={16} tint={colors.muted} />
              </Press>
            </View>
          </If>
          <If when={!!store.quotedText()}>
            <View style={{ flexDirection: "row", gap: 7, alignItems: "center", marginVertical: 5,
              borderRadius: 12, paddingLeft: 10, paddingRight: 6, paddingVertical: 5, backgroundColor: alpha(colors.text, 0.05) }}>
              <If when={!codeQuote()}><View style={{ width: 2, alignSelf: "stretch", backgroundColor: colors.faint }} /></If>
              <If when={codeQuote()} else={<Text style={{ flex: 1, color: colors.muted, numberOfLines: 2, fontSize: 13 }}>{store.quotedText()}</Text>}>
                <FileGlyph path={codeQuote()?.[1] ?? ""} />
                <Text style={{flex:1,fontSize:13,color:"#5498dc",numberOfLines:1}}>{(codeQuote()?.[1].split("/").at(-1) ?? "")+"#L"+codeQuote()?.[2]}</Text>
              </If>
              <View role="button" style={{width:24,height:24,borderRadius:5,alignItems:"center",justifyContent:"center"}} hoverStyle={{backgroundColor:alpha(colors.text,.13)}} accessibilityLabel={zh() ? "取消引用" : "Remove quote"} onPress={() => store.quotedText.set(null)}>
                <Icon name="close" size={16} tint={colors.muted} />
              </View>
            </View>
          </If>
          <View onLayout={({ bounds }) => width.set(bounds.size.width)}
            style={{ paddingLeft: stacked() ? 12 : 52, paddingRight: stacked() ? 12 : 94, paddingBottom: stacked() ? 40 : 0 }}>
            <Input
              ref={input}
              testID="app-composer-input"
              value={store.draft()}
              multiline
              onPaste={files.paste} pasteBehavior="report" pasteMaxSize={files.pasteLimit}
              placeholder={hint()}
              submitBehavior={platform.desktop && store.settings().hardwareEnterSends ? "submit" : "newline"}
              onChange={({ value }) => suggestions.change(value)}
              onSubmit={({ text }) => suggestions.enter(text)}
              onContentSizeChange={({ size }) => content.set(size)}
              onSelectionChange={({ start, end }) => suggestions.move(start, end)}
              onCompositionChange={({ composing }) => suggestions.composing.set(composing)}
              captureKeys={suggestions.choices().length ? ["up", "down", "escape", "tab"] : "none"}
              onKeyDown={suggestions.keyDown}
              style={{ height: editorHeight(), fontSize: 15, lineHeight: 22, paddingVertical: 7, color: colors.text,
                placeholderColor: colors.faint, caretColor: colors.text, selectionColor: alpha(colors.text, 0.2) }}
            />
            <View style={{ position: "absolute", left: 0, bottom: 0 }}>
              <Menu placement="top" align="start" offset={10} {...menuPopup({ side: "top", minWidth: 200 })}
                onOpenChange={({ open }) => { plusOpen.set(open); if (open) suggestions.dismiss(); }}
                trigger={
                  <View testID="app-composer-plus" accessibilityLabel={zh() ? "添加与工具" : "Add and tools"}
                    {...roundButtonLook("secondary", { size: 36 })}>
                    <View style={{ transform: plusOpen() ? "rotate(45deg)" : "rotate(0deg)",
                      transitionProperty: "transform", transitionDuration: 160 }}>
                      <Icon name="plus" size={20} tint={colors.text} />
                    </View>
                  </View>
                }>
                <ToolItem icon="folder" title={zh() ? "选择文件" : "Choose files"} onSelect={files.pick} />
                <If when={!platform.desktop}>
                  <ToolItem icon="file" title={zh() ? "提及文件" : "Mention file"} onSelect={suggestions.mention} />
                </If>
                <If when={empty()}>
                  <ToolItem icon="code" title={zh() ? "斜杠命令" : "Slash commands"} onSelect={() => suggestions.edit("/")} />
                </If>
                <ToolItem icon="code" title={`${zh() ? "内核" : "Backend"} · ${chat().backend}`} onSelect={() => store.executeSlashCommand("/kernel")} />
                <ToolItem icon="external" title={zh() ? "托管分享" : "Hosted links"} onSelect={() => store.overlay.set("hosted-share")} />
                <ToolItem icon="file" title={zh() ? "导入配置" : "Import configuration"} onSelect={() => store.overlay.set("config-import")} />
                <ToolItem icon="lists" title={zh() ? "规划模式" : "Plan mode"} selected={chat().planMode}
                  onSelect={() => store.executeSlashCommand("/plan")} />
                <ToolItem icon="spark" title={zh() ? "技能" : "Skills"} onSelect={() => store.overlay.set("skills")} />
                <ToolItem icon="terminal" title={zh() ? "终端" : "Terminal"} onSelect={() => props.onOpenPage("terminal")} />
                <ToolItem icon="external" title={expanded() ? (zh() ? "收起编辑器" : "Collapse editor") : (zh() ? "展开编辑器" : "Expand editor")}
                  onSelect={() => { expanded.set(!expanded()); input?.focus(); }} />
                <If when={chat().running}>
                  <ToolItem icon="chat" title={zh() ? "直接插话" : "Steer"} selected={store.sendMode() === "steer"} onSelect={() => store.sendMode.set("steer")} />
                  <ToolItem icon="pause" title={zh() ? "打断并发送" : "Interrupt"} selected={store.sendMode() === "interrupt"} onSelect={() => store.sendMode.set("interrupt")} />
                  <ToolItem icon="clock" title={zh() ? "排队发送" : "Queue"} selected={store.sendMode() === "queue"} onSelect={() => store.sendMode.set("queue")} />
                </If>
              </Menu>
            </View>
            <View testID="app-composer-dictate" role="button" accessibilityLabel={mic.label()} tooltip={<Tip label={mic.label()} />}
              disabled={suggestions.composing() || store.sending()} onPress={mic.toggle} focusVisibleStyle={focusRing()} activeStyle={pressFade}
              style={{ position: "absolute", bottom: 0, right: 42, height: 36, width: 40, borderRadius: chrome.composerRadius,
                justifyContent: "center", alignItems: "center" }}>
              <Text style={{ color: colors.text, fontSize: 13, userSelect: "none" }}>{mic.active() ? "■" : (zh() ? "听写" : "Mic")}</Text>
            </View>
            <View testID="app-composer-send" role="button" disabled={disabled()} onPress={pressSend}
              accessibilityLabel={stop() ? (zh() ? "停止生成" : "Stop generating") : (zh() ? "发送" : "Send")}
              accessibilityState={{ disabled: disabled() }} focusVisibleStyle={focusRing()} activeStyle={pressFade}
              hoverStyle={disabled() ? undefined : { opacity: 0.85 }}
              style={{ position: "absolute", bottom: 0, right: 0, width: 36, height: 36, borderRadius: chrome.composerRadius, borderCurve: "continuous",
                alignItems: "center", justifyContent: "center", backgroundColor: disabled() ? alpha(colors.text, 0.065) : colors.text }}>
              <If when={store.sending() || files.loading()} else={
                <If when={stop()} else={<Icon name="arrow-up" size={21} weight={2} tint={disabled() ? colors.faint : colors.surface} />}>
                  <View style={{ width: 13, height: 13, borderRadius: 3, backgroundColor: disabled() ? colors.faint : colors.surface }} />
                </If>
              }>
                <Spinner size={16} tint={colors.muted} />
              </If>
            </View>
            <Suggestions state={suggestions} anchor={input} />
          </View>
        </View>
      </View>
    </View>
  );
}
