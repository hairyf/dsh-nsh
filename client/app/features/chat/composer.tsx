import { LucideIcon } from "../../../components/gallery-ui/toast-icons";
import { ComposerQueue } from "./composer-queue";
import { ChatLayout } from "./layout";
import { Slot } from "../../../inject/slots";
import { workspaceCommand } from "../../../inject/workspace";
import { ContextSummary } from "./context-summary";
import { browserQuoteLabel } from "./message-context";
import { commentLabel } from "../../../shared/draft-comments";
import {
  cleanup,
  computed,
  effect,
  fontScale,
  keyboardFrame,
  keymap,
  platform,
  safeAreaInsets,
  Scroll,
  signal,
  Text,
  View,
  type InputRef,
  type JSX,
  type ViewProps,
} from "nsh";
import { viewport as windowSize } from "../../../components/native/zoom";
import { Button as BaseButton, Input, Menu, MenuItem } from "nsh/base";
import {
  alpha,
  colors,
  focusRing,
  Icon,
  menuItemGlyph,
  menuItemLabel,
  menuItemLook,
  menuPopup,
  pressFade,
  roundButtonLook,
  Spinner,
  tints,
  type IconName,
} from "../../../components/gallery-ui/index";
import type { DshStore } from "../../../shared/app-store";
import { FileGlyph } from "../files/file-tree";
import { ComposerDock, ComposerStats, DesktopControls, dockSurface } from "./composer-dock";
import { chrome } from "../../config/layout";
import { general } from "../../config/general";
import { composerActions, beforeSend } from "../../../inject/actions";
import { composerSuggestions, Suggestions } from "./composer-suggestions";
import { composerFiles, DraftFiles, type AttachmentDraft } from "./composer-files";
import { FilePickerDialog } from "../../ui/file-picker";
import { disconnectedWorkspace } from "../ssh-workspace/active";

export interface ComposerProps {
  store: DshStore;
  compact: boolean;
  welcome?: boolean;
  bottomInsetHandled?: boolean;
  bindFileDrop?: (handler?: ViewProps["onFileDrop"]) => void;
  draggingFiles?: boolean;
  sessionId?: () => string;
  embedded?: {
    testID: string;
    beforeInput?: () => JSX.Element;
    emptyAction?: { visible(): boolean; render(): JSX.Element };
    attachments?: AttachmentDraft;
    placeholder: () => string;
    send: (text: string) => void;
    stop: () => void;
    blocked: () => boolean;
    // Controlled text mode has no workspace, commands or session-bound extensions.
    textOnly?: {
      value: () => string;
      change: (text: string) => void;
      sending: () => boolean;
      running: () => boolean;
      readOnly?: () => boolean;
      hidden?: () => boolean;
      focusRequest?: () => number;
      hasContent?: () => boolean;
      stopWhileDrafting?: boolean;
    };
  };
  onOpenPage: (cmd: string, arg?: string) => boolean | void;
}

function ToolItem(props: {
  icon: IconName;
  title: string;
  selected?: boolean;
  onSelect: () => void;
}) {
  return (
    <MenuItem onSelect={props.onSelect} {...menuItemLook()}>
      <Icon name={props.icon} {...menuItemGlyph()} />
      <Text style={menuItemLabel()}>{props.title}</Text>
      <If when={props.selected}>
        <Icon name="check" size={14} tint={colors.text} />
      </If>
    </MenuItem>
  );
}

export function Composer(props: ComposerProps) {
  const { store, embedded } = props;
  const desktop = ChatLayout() === "desktop" && !embedded;
  const inset = () => (props.compact ? 12 : desktop ? 16 : 24);
  const textOnly = embedded?.textOnly;
  const draft = textOnly ? textOnly.value : store.draft;
  const sending = textOnly ? textOnly.sending : store.sending;
  const insets = safeAreaInsets();
  const zh = () => store.settings().lang === "zh-CN";
  const chat = store.transcript;
  const plan = () => store.activeSessionId()
    ? (store.conversation ?? chat)().planMode
    : !!store.draftSetup?.().planMode;
  const browserLabel = computed(() =>
    textOnly ? "" : browserQuoteLabel(store.quotedText() ?? ""),
  );
  const comments = computed(() =>
    embedded
      ? []
      : store.draftComments().map((item) => ({
          source:
            item.kind === "browser"
              ? [item.title, item.url].filter(Boolean).join("\n")
              : commentLabel(item),
          text: item.text,
          comment: item.comment,
        })),
  );
  const codeQuote = computed(() =>
    textOnly ? null : /^([^\n]+)#L(\d+(?:-\d+)?)\n/.exec(store.quotedText() ?? ""),
  );
  const plusOpen = signal(false);
  const expanded = signal(false);
  const width = signal(0);
  const content = signal({ width: 0, height: 22 });
  let input: InputRef | undefined;

  const locked = () => !embedded && sending();
  const readOnly = () => !!textOnly?.readOnly?.();
  const focusRequest = embedded ? textOnly?.focusRequest : store.focusRequest;
  if (focusRequest) {
    let last = focusRequest();
    effect(() => {
      const next = focusRequest();
      if (next === last) return;
      last = next;
      if (!readOnly()) input?.focus();
    });
  }

  const tools = composerActions(store, {
    testID: embedded?.testID ?? "app",
    owner: () =>
      textOnly
        ? (props.sessionId?.() ?? "")
        : JSON.stringify([chat().sessionId, chat().backend, store.draftGeneration()]),
    blocked: () => !!textOnly?.hidden?.() || busy() || !!embedded?.blocked(),
    value: draft,
    change: textOnly ? textOnly.change : store.draft.set,
  });
  // Pressing a toolbar button can move focus away from the text field.
  effect(() => {
    if (tools.active())
      return keymap.bind("escape", tools.cancel, { when: "always", overFocused: true });
  });
  const toolWidth = tools.width;
  const editorSpace = signal(0);
  const lineHeight = () => Math.ceil(22 * fontScale());
  const singleLineHeight = () => Math.max(36, lineHeight() + 14);
  const toolRowHeight = 40;
  // Compare against the *closed* text box even when the keys move below it.
  // Otherwise a line that just fits the expanded editor makes it oscillate.
  const stacked = computed(
    () =>
      props.welcome ||
      tools.active() ||
      expanded() ||
      (!!draft() &&
        (content().height > lineHeight() + 3 ||
          (width() > 0 && content().width > width() - 104 - toolWidth()) ||
          draft().includes("\n"))),
  );
  // Only move controls below the text when a full line still fits above them.
  const separateTools = () => stacked() && editorSpace() >= singleLineHeight() + toolRowHeight;
  const editorHeight = () => {
    const room = windowSize().height - keyboardFrame().height;
    if (expanded()) return Math.max(44, Math.min(440, room * 0.53));
    if (desktop) return Math.max(props.welcome ? 52 : 36, Math.min(14 * 24 + 4, room * 0.4, content().height + 4));
    if (!stacked()) return singleLineHeight();
    return Math.max(
      singleLineHeight(),
      14 + Math.min(6 * lineHeight(), room * 0.4, content().height),
    );
  };
  const files =
    embedded && !embedded.attachments
      ? undefined
      : composerFiles(store, () => input, embedded?.attachments);
  const draggingHere = signal(false);
  const receive: ViewProps["onFileDrop"] = (event) => {
    draggingHere.set(false);
    files?.drop(event);
  };
  if (files && props.bindFileDrop) {
    props.bindFileDrop(files.drop);
    cleanup(() => props.bindFileDrop?.());
  }
  const attachments = () =>
    textOnly
      ? !!textOnly.hasContent?.()
      : !embedded && (store.draftImages().length > 0 || store.draftComments().length > 0);
  const empty = () => !draft().trim() && !attachments();
  const stop = () =>
    (textOnly ? textOnly.running() : chat().running) && (textOnly?.stopWhileDrafting || empty());
  const disconnected = computed(
    () => !embedded && platform.desktop && disconnectedWorkspace(store),
  );
  const busy = () =>
    embedded
      ? readOnly() ||
        sending() ||
        files?.loading() ||
        ((!!textOnly || !stop()) && embedded.blocked())
      : files?.loading() ||
        !store.runtime().connected ||
        store.starting() ||
        store.sending() ||
        store.recalling?.() ||
        store.syncing() ||
        !!store.syncError() ||
        (disconnected() && !stop() && !store.canConnectWorkspace?.());
  const resume = () => !embedded && store.canResumeQueue();
  const showEmptyAction = () =>
    empty() && !stop() && !busy() && !tools.active() && !!embedded?.emptyAction?.visible();
  const disabled = () => tools.active() || busy() || (empty() && !stop() && !resume());
  const hint = () => {
    if (embedded) return embedded.placeholder();
    if (!store.runtime().connected)
      return zh() ? "连接引擎后即可发送" : "Connect to the engine to send";
    if (chat().questions.length || chat().approvals.length)
      return zh() ? "等你回应…" : "Waiting for your response…";
    if (chat().running && store.sendMode() === "queue")
      return zh() ? "加入队列，回复完成后发送…" : "Queue a message for the next turn…";
    if (chat().running) return zh() ? "可直接插话…" : "Send a follow-up…";
    return zh() ? "给 DSH 发消息…" : "Message DSH…";
  };
  const submit = (value: string) => {
    if (tools.active() || busy()) return;
    if (!value.trim() && !attachments()) {
      if (resume()) store.resumeQueue();
      return;
    }
    beforeSend(store);
    input?.commitComposition();
    if (embedded) {
      if (!stop()) embedded.send(value);
      return;
    }
    const command = /^\/(\S+)(?:\s+([\s\S]+))?$/.exec(value.trim());
    if (platform.desktop && command && workspaceCommand(store, command[1].toLowerCase())) {
      if (attachments() || store.quotedText()) {
        store.showNotice(
          command[1],
          zh()
            ? "请先移除附件与引用，再运行命令。"
            : "Remove attachments and quotes before running this command.",
          "warning",
        );
        return;
      }
      store.runDraftCommand(() => props.onOpenPage(command[1].toLowerCase(), command[2]) !== false);
      return;
    }
    if (attachments()) store.submit(value.trim(), undefined, true);
    else store.sendPrompt(value, undefined, props.onOpenPage);
    if (!store.draft()) expanded.set(false);
  };
  const suggestions = textOnly
    ? undefined
    : composerSuggestions(store, () => input, submit, busy, true);
  const pressSend = () => {
    if (disabled()) return;
    if (!stop()) return submit(draft());
    if (embedded) return embedded.stop();
    const sessionId = store.activeSessionId();
    if (sessionId) void store.sessionCommand("sessions/cancel", { sessionId });
  };

  // The phone toolbar can scroll when even a single line would hit the keyboard.
  const shrink = desktop ? undefined : 1;
  const Toolbar = () => (
    <Slot name="conversation.composer.bar" store={store} owner={{ embedded: !!embedded }}>
      <ComposerDock
        store={store}
        onOpenPage={props.onOpenPage}
        embedded={embedded?.testID}
        separateControls={desktop}
      />
    </Slot>
  );
  return (
    <View
      style={{
        flexShrink: shrink,
        paddingHorizontal: inset(),
        paddingTop: 6,
        paddingBottom:
          (desktop ? (props.welcome ? 0 : 8) : props.compact ? 8 : 16) +
          (props.bottomInsetHandled || keyboardFrame().height ? 0 : insets().bottom),
      }}
    >
      <View
        style={{
          width: "100%",
          maxWidth: general().contentWidth - (desktop ? 2 * inset() : 0),
          alignSelf: "center",
          gap: desktop ? 4 : 6,
          flexShrink: shrink,
        }}
      >
        <If when={!textOnly}>
          <If
            when={desktop}
            else={
              <Scroll
                style={{ flexShrink: 1 }}
                keyboardShouldPersistTaps="handled"
                testID="composer-toolbar-scroll"
              >
                <Toolbar />
              </Scroll>
            }
          >
            <Toolbar />
          </If>
        </If>
        <If when={!embedded && !!chat().queue?.length}>
          <ComposerQueue store={store} />
        </If>
        {embedded?.beforeInput?.()}
        <View
          testID={embedded ? embedded.testID + "-composer-surface" : "app-composer-surface"}
          onFileDragEnter={() => draggingHere.set(true)}
          onFileDragLeave={() => draggingHere.set(false)}
          onFileDrop={files ? receive : undefined}
          style={{
            ...dockSurface(),
            ...(props.draggingFiles || draggingHere()
              ? { ...focusRing(), backgroundColor: tints.accent }
              : {}),
            padding: desktop ? 8 : 6,
            flexShrink: shrink,
            minHeight: desktop ? undefined : singleLineHeight() + 12,
          }}
        >
          <If when={!!files}>
            <FilePickerDialog picker={files!.picker} />
            <Slot name="conversation.input.attachments" store={store}>
              <DraftFiles store={store} target={embedded?.attachments} showText={files!.showText} />
            </Slot>
          </If>
          <Slot name="conversation.input.activity" store={store} owner={{ embedded: !!embedded }} />
          <If when={!embedded && store.draftComments().length > 0}>
            <ContextSummary
              identity={String(store.draftGeneration())}
              zh={zh()}
              comments={comments()}
              remove={(index) => {
                if (!locked()) store.removeDraftComment(store.draftComments()[index]);
              }}
            />
          </If>
          <If when={!textOnly && !!store.quotedText()}>
            <View
              style={{
                flexDirection: "row",
                gap: 7,
                alignItems: "center",
                marginVertical: 5,
                borderRadius: 12,
                paddingLeft: 10,
                paddingRight: 6,
                paddingVertical: 5,
                backgroundColor: alpha(colors.text, 0.05),
              }}
            >
              <Slot
                name="conversation.input.reference.icon"
                store={store}
                entryKey={browserLabel() ? "browser" : codeQuote() ? "code" : "text"}
                owner={{ quote: store.quotedText() }}
              />
              <If when={browserLabel()}>
                <View style={{ flex: 1 }}>
                  <ContextSummary
                    identity={store.quotedText() ?? ""}
                    zh={zh()}
                    title={browserLabel()}
                    quote={store.quotedText() ?? ""}
                  />
                </View>
              </If>
              <If when={!browserLabel() && !codeQuote()}>
                <View style={{ width: 2, alignSelf: "stretch", backgroundColor: colors.faint }} />
              </If>
              <If when={!browserLabel() && !codeQuote()}>
                <Text style={{ flex: 1, color: colors.muted, numberOfLines: 2, fontSize: 13 }}>
                  {store.quotedText()}
                </Text>
              </If>
              <If when={codeQuote()}>
                <FileGlyph path={codeQuote()?.[1] ?? ""} />
                <Text style={{ flex: 1, fontSize: 13, color: "#5498dc", numberOfLines: 1 }}>
                  {(codeQuote()?.[1].split("/").at(-1) ?? "") + "#L" + codeQuote()?.[2]}
                </Text>
              </If>
              <BaseButton
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: 5,
                  alignItems: "center",
                  justifyContent: "center",
                }}
                hoverStyle={{ backgroundColor: alpha(colors.text, 0.13) }}
                accessibilityLabel={zh() ? "取消引用" : "Remove quote"}
                disabled={locked()}
                onPress={() => store.quotedText.set(null)}
              >
                <Icon name="close" size={16} tint={colors.muted} />
              </BaseButton>
            </View>
          </If>
          <View
            onLayout={({ bounds }) => {
              width.set(bounds.size.width);
              if (!desktop) editorSpace.set(bounds.size.height);
            }}
            style={
              desktop
                ? {}
                : {
                    flexShrink: 1,
                    height: editorHeight() + (stacked() ? toolRowHeight : 0),
                    paddingLeft: separateTools() ? 12 : 52,
                    paddingRight: separateTools() ? 12 : 52 + toolWidth(),
                    paddingBottom: separateTools() ? toolRowHeight : 0,
                  }
            }
          >
            <If when={empty()}>
              <Slot
                name="conversation.input.placeholder"
                store={store}
                owner={{ placeholder: hint() }}
              />
            </If>
            <Input
              ref={(node) => {
                input = node;
              }}
              testID={
                textOnly
                  ? `${embedded!.testID}-input`
                  : embedded
                    ? embedded.testID + "-composer"
                    : "app-composer-input"
              }
              value={draft()}
              readonly={readOnly()}
              multiline
              {...(!files
                ? {}
                : {
                    onPaste: files.paste,
                    pasteBehavior: "report" as const,
                    pasteMaxSize: files.pasteLimit,
                  })}
              placeholder={hint()}
              submitBehavior={
                platform.desktop && store.settings().hardwareEnterSends ? "submit" : "newline"
              }
              onChange={({ value }) => {
                if (readOnly()) return;
                if (textOnly) textOnly.change(value);
                else suggestions?.change(value);
              }}
              onSubmit={({ text }) => {
                if (readOnly()) return;
                if (textOnly) submit(text);
                else suggestions?.enter(text);
              }}
              onContentSizeChange={({ size }) => content.set(size)}
              onSelectionChange={({ start, end }) => suggestions?.move(start, end)}
              onCompositionChange={({ composing }) => suggestions?.composing.set(composing)}
              onFocus={() => suggestions?.focused.set(true)}
              onBlur={() => suggestions?.focused.set(false)}
              style={{
                ...(desktop ? { height: editorHeight() } : { flex: 1 }),
                fontSize: desktop ? 14 : 15,
                lineHeight: desktop ? 24 : 22,
                ...(desktop ? { paddingLeft: 6, paddingRight: 4, paddingTop: 4 } : { paddingVertical: 7 }),
                color: colors.text,
                placeholderColor: colors.faint,
                caretColor: colors.text,
                selectionColor: alpha(colors.text, 0.2),
              }}
            />
            <View
              style={
                desktop
                  ? { marginTop: 16, minHeight: 32 }
                  : {
                      position: "absolute",
                      left: 0,
                      right: 0,
                      bottom: 0,
                      height: 36,
                      pointerEvents: "box-none",
                    }
              }
            >
            <If when={desktop && !tools.active()}>
              <DesktopControls store={store} width={width()} trailing={toolWidth()} />
            </If>
            <If when={!tools.active()}>
              <View style={{ position: "absolute", left: 0, top: 0 }}>
                <Menu
                  open={plusOpen() && !locked()}
                  placement="top"
                  align="start"
                  offset={10}
                  {...menuPopup({ side: "top", minWidth: 200 })}
                  onOpenChange={({ open }) => {
                    plusOpen.set(open && !locked());
                    if (open) suggestions?.dismiss();
                  }}
                  trigger={
                    <View
                      testID={embedded ? embedded.testID + "-composer-plus" : "app-composer-plus"}
                      disabled={locked()}
                      accessibilityState={{ selected: desktop && plan() }}
                      accessibilityLabel={zh() ? "添加与工具" : "Add and tools"}
                      {...roundButtonLook("secondary", { size: desktop ? 32 : 36 })}
                    >
                      <View
                        style={{
                          transform: plusOpen() ? "rotate(45deg)" : "rotate(0deg)",
                          transitionProperty: "transform",
                          transitionDuration: 160,
                        }}
                      >
                        <Icon name="plus" size={desktop ? 16 : 20} tint={desktop && plan() ? colors.accent : colors.text} />
                      </View>
                    </View>
                  }
                >
                  <If when={!!files}>
                    <ToolItem
                      icon="folder"
                      title={zh() ? "选择文件" : "Choose files"}
                      onSelect={files!.pick}
                    />
                  </If>
                    <If when={!!suggestions}>
                      <If
                        when={!embedded}
                        else={
                          <>
                            <ToolItem
                              icon="file"
                              title={zh() ? "提及文件" : "Mention file"}
                              onSelect={suggestions!.mention}
                            />
                            <ToolItem
                              icon="lists"
                              title={zh() ? "规划模式" : "Plan mode"}
                              selected={chat().planMode}
                              onSelect={() => store.executeSlashCommand("/plan")}
                            />
                          </>
                        }
                      >
                        <If when={!desktop}>
                          <ToolItem
                            icon="file"
                            title={zh() ? "提及文件" : "Mention file"}
                            onSelect={suggestions!.mention}
                          />
                        </If>
                        <If when={empty()}>
                          <ToolItem
                            icon="code"
                            title={zh() ? "斜杠命令" : "Slash commands"}
                            onSelect={() => suggestions?.edit("/")}
                          />
                        </If>
                        <Slot
                          name="conversation.input.plan"
                          store={store}
                          owner={{ locked: store.syncing() }}
                        >
                          <ToolItem
                            icon="lists"
                            title={zh() ? "规划模式" : "Plan mode"}
                            selected={plan()}
                            onSelect={() =>
                              store.executeSlashCommand(plan() ? "/plan off" : "/plan on")
                            }
                          />
                        </Slot>
                        <ToolItem
                          icon="spark"
                          title={zh() ? "技能" : "Skills"}
                          onSelect={() => store.overlay.set("skills")}
                        />
                        <ToolItem
                          icon="terminal"
                          title={zh() ? "终端" : "Terminal"}
                          onSelect={() => props.onOpenPage("terminal")}
                        />
                      </If>
                    </If>
                  <ToolItem
                    icon="external"
                    title={
                      expanded()
                        ? zh()
                          ? "收起编辑器"
                          : "Collapse editor"
                        : zh()
                          ? "展开编辑器"
                          : "Expand editor"
                    }
                    onSelect={() => {
                      expanded.set(!expanded());
                      input?.focus();
                    }}
                  />
                  <If when={!textOnly && chat().running}>
                    <ToolItem
                      icon="chat"
                      title={zh() ? "直接插话" : "Steer"}
                      selected={store.sendMode() === "steer"}
                      onSelect={() => store.sendMode.set("steer")}
                    />
                    <ToolItem
                      icon="pause"
                      title={zh() ? "打断并发送" : "Interrupt"}
                      selected={store.sendMode() === "interrupt"}
                      onSelect={() => store.sendMode.set("interrupt")}
                    />
                    <ToolItem
                      icon="clock"
                      title={zh() ? "排队发送" : "Queue"}
                      selected={store.sendMode() === "queue"}
                      onSelect={() => store.sendMode.set("queue")}
                    />
                  </If>
                </Menu>
              </View>
            </If>
            {tools.render()}
            <If
              when={showEmptyAction()}
              else={
                  <BaseButton
                    testID={
                      textOnly
                        ? `${embedded!.testID}-${stop() ? "stop" : "send"}`
                        : embedded
                          ? embedded.testID + "-composer-send"
                          : "app-composer-send"
                    }
                    disabled={disabled()}
                    onPress={pressSend}
                    accessibilityLabel={
                      resume()
                        ? zh()
                          ? "继续队列"
                          : "Resume queue"
                        : stop()
                          ? zh()
                            ? "停止生成"
                            : "Stop generating"
                          : zh()
                            ? "发送"
                            : "Send"
                    }
                    accessibilityState={{ disabled: disabled() }}
                    focusVisibleStyle={focusRing()}
                    activeStyle={pressFade}
                    hoverStyle={disabled() ? undefined : { opacity: 0.85 }}
                    style={{
                      position: "absolute",
                      bottom: 0,
                      right: 0,
                      width: desktop ? 32 : 36,
                      height: desktop ? 32 : 36,
                      borderRadius: chrome.composerRadius,
                      borderCurve: "continuous",
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: desktop
                        ? colors.accentFill
                        : disabled()
                          ? alpha(colors.text, 0.065)
                          : colors.text,
                      opacity: desktop && disabled() && !sending() ? 0.4 : 1,
                    }}
                  >
                    <If
                      when={sending() || files?.loading()}
                      else={
                        <If
                          when={stop()}
                          else={
                            <If
                              when={resume()}
                              else={
                                <LucideIcon
                                  name="arrow-up"
                                  size={desktop ? 18 : 21}
                                  tint={
                                    desktop
                                      ? colors.onAccent
                                      : disabled()
                                        ? colors.faint
                                        : colors.surface
                                  }
                                />
                              }
                            >
                              <LucideIcon
                                name="play"
                                size={desktop ? 16 : 15}
                                tint={desktop ? colors.onAccent : colors.surface}
                              />
                            </If>
                          }
                        >
                          <LucideIcon
                            name="square-filled"
                            size={12}
                            tint={desktop ? colors.onAccent : colors.surface}
                          />
                        </If>
                      }
                    >
                      <Spinner size={16} tint={desktop ? colors.onAccent : colors.muted} />
                    </If>
                  </BaseButton>
              }
            >
              <View style={{ position: "absolute", bottom: 0, right: 0 }}>
                {embedded?.emptyAction?.render()}
              </View>
            </If>
            </View>
            <If when={!!suggestions}>
              <Suggestions state={suggestions!} anchor={input} />
            </If>
          </View>
        </View>
        <If when={desktop && (!props.welcome || !!store.conversation().metrics?.sessionStats?.steps) && (store.settings().transcriptView !== "compact" || store.verboseTranscript())}>
          <View style={{ flexDirection: "row", justifyContent: "center", alignItems: "center", minHeight: 22, gap: 12 }}>
            <Slot name="conversation.composer.dock" store={store} />
            <ComposerStats store={store} />
          </View>
        </If>
      </View>
    </View>
  );
}
