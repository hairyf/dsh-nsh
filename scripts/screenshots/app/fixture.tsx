import { host, mount, View } from "nsh";
import { ChatLayout } from "../../../client/app/features/chat/layout";
import { ConversationBody } from "../../../client/app/features/chat/conversation-body";
import { ConversationBar } from "../../../client/app/shell/chrome";
import { createDetailLayout } from "../../../client/app/shell/detail-layout";
import { Shell } from "../../../client/app/shell/shell";
import { atlasStore } from "./atlas";

mount(() => {
  const store = atlasStore();
  if (!host.params.phone) return <Shell store={store} />;

  const create = () => store.newDraft(store.transcript().cwd ?? undefined, "atlas");
  const details = createDetailLayout(store.activeSessionId, () => 0);
  return (
    <ChatLayout.Provider value="mobile">
      <View class="flex-1 bg-background">
        <ConversationBar store={store} compact menu={() => {}} details={details} create={create} />
        <ConversationBody store={store} compact />
      </View>
    </ChatLayout.Provider>
  );
});
