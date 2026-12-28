import { mount, View, windowSize } from "nsh";
import { ConversationBody } from "../../../client/app/features/chat/conversation-body";
import { ConversationBar } from "../../../client/app/shell/chrome";
import { Shell } from "../../../client/app/shell/shell";
import { atlasStore } from "./atlas";

mount(() => {
  const store = atlasStore();
  if (windowSize().width >= 640) return <Shell store={store} />;

  // Host the compact conversation without the Windows title bar.
  return (
    <View class="flex-1 bg-background" style={{ paddingTop: 52, paddingBottom: 32 }}>
      <ConversationBar
        store={store}
        compact
        menu={() => {}}
        details={() => {}}
        showPanelKey={false}
        create={() => store.newDraft(store.transcript().cwd ?? undefined, "atlas")}
      />
      <ConversationBody store={store} compact />
    </View>
  );
});
