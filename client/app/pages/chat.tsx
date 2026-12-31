import { Slot } from "../../inject/slots";
import { computed, effect, linkedSignal, Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { colors, Icon } from "../../components/gallery-ui";
import { bindFileOpener } from "../../components/file-opener";
import { ConversationPanels } from "../shell/conversation-panels";
import type { DshStore } from "../../shared/app-store";
import { createPreviewCache, previewValue } from "../../shared/conversation-cache";
import { ConversationBar } from "../shell/chrome";
import type { DetailLayout } from "../shell/detail-layout";
import { ConversationBody } from "../features/chat/conversation-body";
import type { FindRequest } from "../features/chat/transcript-find";
import { column as chatColumn } from "../features/chat/message-list";
import { DetailContent } from "../features/workspace/session-detail";
import { OverviewHost } from "../features/workspace/overview";
import type { MobileConnection } from "../utils/mobile-connection";

type Props = {
  find?: FindRequest | null;
  closeFind?: () => void;
  store: DshStore; compact: boolean; menu: () => void; create: () => void;
  onOpenPage: (cmd: string, arg?: string) => void; details: DetailLayout;
  mobileConnection?: MobileConnection;
};

export function Chat(p: Props) {
  const details = p.details;
  bindFileOpener(p.store, () => details.openWorkspace("files"));
  const browserSession = details.browserSession;
  const progress = details.browserProgress;
  // Restore action labels only. A fresh browser event owns the live controls.
  const history = computed(() => {
    p.store.deviceScope();
    return createPreviewCache<{ owner: string; actions: string[] }>();
  });
  effect(() => history().clear);
  const createdAt = computed(() => {
    const id = browserSession();
    return id ? p.store.sessions().find((row) => row.id === id)?.createdAt : undefined;
  });
  const historyKey = computed(() => [browserSession(), createdAt()]);
  const recent = linkedSignal<string[]>(() => history().read(historyKey())?.actions ?? []);
  const expanded=linkedSignal<boolean>(()=>{browserSession();return false;});
  const zh = () => p.store.settings().lang === "zh-CN";
  effect(() => {
    const sessionId = browserSession();
    if (!sessionId) return;
    const key = historyKey();
    const cache = history();
    let owner = cache.read(key)?.owner ?? "";
    let disposed = false;
    let last = "";
    const check = async () => {
      let delay = p.store.transcript().running ? 120 : 500;
      try {
        const {pendingId,activity} = await p.store.requestAsync<{pendingId?:string;activity?:{id:string;childId:string;intention:string;thinking?:boolean;reasoning?:boolean}}>('dsh/http', {
          method:'POST', path:'/api/browser-agent/next', body:{sessionId,peek:true},
        });
        if (disposed || browserSession() !== sessionId) return;
        const id = activity?.id || pendingId;
        const thinking = !!activity?.thinking || !activity?.intention;
        const reasoning = activity?.reasoning === true;
        const prev=progress();
        const text = activity?.intention?.trim() || prev?.text || (zh()?'打开浏览器':'Opening browser');
        if(!id) { if(prev) progress.set(null); }
        else {
          if(activity?.childId&&owner!==activity.childId){
            owner = activity.childId;
            cache.remove(key);
            recent.set([]);
            expanded.set(false);
          }
          if (activity?.intention && id !== activity.childId && recent()[0] !== text) {
            const actions = [text, ...recent().slice(0, 4)];
            recent.set(actions);
            const preview = previewValue({ owner, actions }, null);
            if (preview) cache.save(key, preview);
            else cache.remove(key);
          }
          delay = thinking ? 150 : 100;
          if(prev?.id!==id || prev.text!==text || prev.pending!==(pendingId||'') || prev.thinking!==thinking || prev.reasoning!==reasoning)
            progress.set({id,childId:activity?.childId ?? '',text,thinking,reasoning,pending:pendingId||''});
        }
        if (id && id !== last && !p.store.overlay()) {
          last = id;
          if (!details.shown() || (details.workspaceRequest()?.tab ?? details.desktopSection()) !== 'browser') details.openWorkspace('browser');
        }
      } catch { delay = 1000; }
      finally { if (!disposed) timer = setTimeout(check,delay); }
    };
    let timer = setTimeout(check,0);
    return () => { disposed = true; clearTimeout(timer); };
  });
  let reveal: ((sessionId: string, seq: number) => boolean) | undefined;
  const showPrompt = (seq: number) => {
    if (!reveal?.(p.store.transcript().sessionId, seq)) return;
    if (!details.wide()) details.close();
  };
  return (
    <Slot name="main" store={p.store} entryKey={"conversation"} owner={{ compact: p.compact }}>
      <Slot name="main.conversation" store={p.store} owner={{ compact: p.compact }}>
        <ConversationPanels
          details={details}
          shown={details.shown()}
          maximized={details.maximized()}
          keepMounted={details.desktopTabs().length > 0}
          compact={p.compact}
          zh={zh()}
          testID="session-detail-panel"
          dismiss={details.dismiss}
          Panel={() => (
            <Slot name="rightbar" store={p.store} owner={{ details }}>
              <Slot name="rightbar.session" store={p.store} owner={{ details }}>
                <DetailContent store={p.store} details={details} showPrompt={showPrompt} />
              </Slot>
            </Slot>
          )}
        >
          <OverviewHost store={p.store} details={details}>
            <Slot
              name="conversation.session.header"
              store={p.store}
              owner={{ compact: p.compact, create: p.create }}
            >
              <Slot
                name="conversation.header"
                store={p.store}
                owner={{ compact: p.compact, create: p.create }}
              >
                <ConversationBar
                  store={p.store}
                  compact={p.compact}
                  create={p.create}
                  menu={p.menu}
                  details={details}
                />
              </Slot>
            </Slot>
            <Slot name="conversation.view" store={p.store} owner={{ compact: p.compact }} />
            <Slot name="conversation.session" store={p.store} owner={{ compact: p.compact }}>
              <ConversationBody
                find={p.find}
                closeFind={p.closeFind}
                store={p.store}
                compact={p.compact}
                mobileConnection={p.mobileConnection}
                onOpenPage={p.onOpenPage}
                bindReveal={(fn) => {
                  reveal = fn;
                }}
              >
                <If when={!!browserSession() && (!!progress() || recent().length > 0)}>
                  <View
                    testID="browser-activity-column"
                    style={{ ...chatColumn, paddingHorizontal: p.compact ? 12 : 16, flexShrink: 0 }}
                  >
                    <If when={expanded() && recent().length > 0}>
                      <View testID="browser-history" style={{ gap: 4, paddingVertical: 6 }}>
                        <Each of={recent()}>
                          {(item) => (
                            <Text style={{ fontSize: 13, color: colors.text, numberOfLines: 3 }}>
                              {item()}
                            </Text>
                          )}
                        </Each>
                      </View>
                    </If>
                    <View
                      testID={progress() ? "browser-progress" : "browser-last-step"}
                      style={{
                        flexDirection: "row",
                        alignItems: "center",
                        gap: 7,
                        height: 34,
                        flexShrink: 0,
                        cursor: "pointer",
                      }}
                    >
                      <BaseButton
                        style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 7 }}
                        onPress={() =>
                          progress() ? details.openWorkspace("browser") : expanded.set(!expanded())
                        }
                      >
                        <Icon name="globe" size={15} tint={colors.muted} />
                        <Text
                          style={{
                            flexShrink: 1,
                            fontSize: 13,
                            color: colors.muted,
                            numberOfLines: 1,
                          }}
                        >
                          {!progress()
                            ? (zh() ? "最近操作 · " : "Last action · ") + recent()[0]
                            : (zh() ? "正在使用浏览器" : "Using browser") +
                              (progress()?.reasoning
                                ? zh()
                                  ? " · 思考中"
                                  : " · Thinking"
                                : progress()?.thinking && !progress()?.pending
                                  ? recent().length
                                    ? " · " + recent()[0]
                                    : ""
                                  : " · " + progress()?.text)}
                        </Text>
                      </BaseButton>
                      <If when={recent().length > 0}>
                        <BaseButton
                          testID="browser-history-toggle"
                          onPress={() => expanded.set(!expanded())}
                          style={{ paddingHorizontal: 6, paddingVertical: 5, cursor: "pointer" }}
                        >
                          <Text style={{ fontSize: 12, color: colors.muted }}>
                            {expanded() ? (zh() ? "收起" : "Hide") : zh() ? "查看记录" : "History"}
                          </Text>
                        </BaseButton>
                      </If>
                    </View>
                  </View>
                </If>
              </ConversationBody>
            </Slot>
          </OverviewHost>
        </ConversationPanels>
      </Slot>
    </Slot>
  );
}
