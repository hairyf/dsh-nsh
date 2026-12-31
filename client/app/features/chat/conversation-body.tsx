import { Slot } from "../../../inject/slots";
import { computed, platform, signal, Text, View, type JSX, type ViewProps } from "nsh";
import { Button, colors } from "../../../components/gallery-ui";
import { viewport } from "../../../components/native/zoom";
import { chrome } from "../../config/layout";
import { Composer, type ComposerProps } from "./composer";
import { DesktopStarters } from "./message-empty";
import { column, emptyTranscript, MessageList, type MessageListProps } from "./message-list";

type BodyProps = Pick<
  MessageListProps,
  | "store"
  | "compact"
  | "mobileConnection"
  | "source"
  | "bindReveal"
  | "headerHeight"
  | "find"
  | "closeFind"
> & {
  onOpenPage?: ComposerProps["onOpenPage"];
  embedded?: ComposerProps["embedded"];
  bottomInsetHandled?: boolean;
  busy?: boolean;
  earlier?: () => void;
  start?: () => void;
  readOnly?: string;
  draftError?: string;
  children?: JSX.Element;
};

// The central column is shared. Navigation, panels and the source of pending
// prompts belong to the surrounding page, not to the transcript or editor.
export function ConversationBody(p: BodyProps) {
  const zh = () => p.store.settings().lang === "zh-CN";
  const onOpenPage = p.onOpenPage ?? (() => {});
  const welcome = computed(
    () =>
      platform.desktop &&
      !p.source &&
      !p.find &&
      p.store.runtime().connected &&
      emptyTranscript(p.store),
  );
  const draggingFiles = signal(false);
  const shortWindow = () => viewport().height < chrome.wideWindow.height;
  const starterHeight = signal(0);
  let drop: ViewProps["onFileDrop"];
  const fileDrop: ViewProps["onFileDrop"] = (event) => {
    draggingFiles.set(false);
    if (event.files.length || event.uris.length) drop?.({ ...event, links: [] });
  };
  const Earlier = () => (
    <View style={{ alignItems: "center", paddingTop: 6 }}>
      <Button
        testID={`${p.embedded?.testID}-earlier`}
        label={zh() ? "加载更早消息" : "Load earlier messages"}
        size="small"
        variant="secondary"
        busy={p.busy}
        onPress={() => p.earlier?.()}
      />
    </View>
  );
  return (
    <View
      class="flex-1 overflow-hidden"
      onFileDragEnter={(event) =>
        draggingFiles.set(!!drop && (!event.links.length || !!event.uris.length))
      }
      onFileDragLeave={() => draggingFiles.set(false)}
      onFileDrop={p.readOnly || (p.embedded && !p.embedded.attachments) ? undefined : fileDrop}
    >
      <Slot
        name="conversation.chat.flow"
        store={p.store}
        owner={{
          sessionId: p.source?.sessionId() ?? p.store.activeSessionId(),
          compact: p.compact,
        }}
      >
        <MessageList
          store={p.store}
          compact={p.compact}
          source={p.source}
          mobileConnection={p.mobileConnection}
          find={p.find}
          closeFind={p.closeFind}
          headerHeight={p.headerHeight}
          listHeader={p.earlier ? Earlier : undefined}
          bindReveal={p.bindReveal}
        />
      </Slot>
      <Slot
        name="conversation.chat.aside"
        store={p.store}
        owner={{
          sessionId: p.source?.sessionId() ?? p.store.activeSessionId(),
          compact: p.compact,
        }}
      />
      {p.children}
      <If when={!!p.draftError}>
        <Text style={{ padding: 12, color: colors.muted }}>{p.draftError}</Text>
      </If>
      <If when={!!p.readOnly}>
        <Text style={{ padding: 12, color: colors.muted }}>{p.readOnly}</Text>
      </If>
      <If when={!p.readOnly && !!p.start}>
        <View style={{ alignItems: "center", padding: 12 }}>
          <Button
            testID={`${p.embedded?.testID}-start`}
            label={zh() ? "开始会话" : "Start session"}
            onPress={() => p.start?.()}
            busy={p.busy}
            disabled={p.embedded?.textOnly?.sending()}
          />
        </View>
      </If>
      <If when={!p.readOnly && (!p.source || p.source.loading() || !!p.source.sessionId())}>
        <Slot
          name="conversation.composer"
          store={p.store}
          owner={{
            sessionId: p.source?.sessionId() ?? p.store.activeSessionId(),
            compact: p.compact,
          }}
        >
          <Composer
            welcome={welcome() && !shortWindow()}
            store={p.store}
            compact={p.compact}
            embedded={p.embedded}
            sessionId={p.source?.sessionId}
            bindFileDrop={(handler) => {
              drop = handler;
            }}
            draggingFiles={draggingFiles()}
            bottomInsetHandled={p.bottomInsetHandled}
            onOpenPage={onOpenPage}
          />
        </Slot>
        <If when={welcome()}>
          <View
            style={{ flex: 1, minHeight: starterHeight(), paddingHorizontal: p.compact ? 12 : 24 }}
          >
            <View style={column} onLayout={({ bounds }) => starterHeight.set(bounds.size.height)}>
              <DesktopStarters store={p.store} />
            </View>
          </View>
        </If>
      </If>
    </View>
  );
}
