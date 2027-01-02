import { host, mount, View, windowSize } from "nsh";
import { ConversationBody } from "../../../client/app/features/chat/conversation-body";
import { ConversationBar } from "../../../client/app/shell/chrome";
import { createDetailLayout } from "../../../client/app/shell/detail-layout";
import { Shell } from "../../../client/app/shell/shell";
import { atlasStore } from "./atlas";

mount(() => {
  const store = atlasStore();
  if (windowSize().width >= 640) return <Shell store={store} />;

  // Host the compact conversation without the Windows title bar.
  const create = () => store.newDraft(store.transcript().cwd ?? undefined, "atlas");
  if (host.params.home) create();
  const details = createDetailLayout(store.activeSessionId, () => 0);
  return (
    <View class="flex-1 bg-background" style={{ paddingTop: 52, paddingBottom: 32 }}>
      <ConversationBar
        store={store}
        compact
        menu={() => {}}
        details={details}
        create={create}
      />
      <ConversationBody store={store} compact />
    </View>
  );
});
