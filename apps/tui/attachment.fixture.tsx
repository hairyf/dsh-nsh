import { mount, signal } from "nsh";
import { Backend } from "dsh-native";
import { createDshStore } from "../../shared/app-store";
import type { BootstrapSnapshot, TranscriptItem } from "../../shared/domain-types";
import { TranscriptRow } from "./messages/transcript-row";

// Exercise the real message row and command dispatcher, without a live session.
mount(() => {
  const snapshot: BootstrapSnapshot = JSON.parse(new Backend().bootstrapJson());
  snapshot.settings.lang = "en";
  snapshot.runtime.connected = false;
  const writes: string[] = [];
  const store = createDshStore({
    bootstrapJson: () => JSON.stringify(snapshot),
    async sessionImage(sid, id) {
      if (sid !== "demo" || id !== "sunset") throw new Error("wrong scope");
      return "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAAAkCAMAAAAO0sygAAAADFBMVEX0vJH/8sSyaWlVPVQsXmdJAAAAdklEQVR4nO3SwQqAIBBFUe3+/z+HVaql6czQovAtYgjuoUVu7jPzYcbcQlgBn/YCgBHACAAOA8AGCIRKT3gqASKA0/yJe8/xHfJRAJgBtD3xUvakU9eT38s5QV8A1430j0CDQADQy7vAjUAMZFD9/SjQ2gR+AaxisgrvjL1stgAAAABJRU5ErkJggg==";
    },
    dispatch(action, args) {
      if (action === "migrate/preview") return JSON.stringify({ok:true, value:[{source:"codex"}, {source:"omp"}]});
      writes.push(action);
      if (action === "settings/update") return JSON.stringify({ok:true, value:{...snapshot.settings, ...JSON.parse(args)}});
      return JSON.stringify({ok:true,value:null});
    },
    startRuntime: () => "", runtimeSnapshot: () => "", startServer: () => "", pollEventsJson: () => "[]",
    version: () => "", profile: () => "", defaultHome: () => "", serverUrl: () => "", port: () => 0,
  });
  store.activeSessionId.set("demo");
  for (const command of ["/team", "/team status", "/team unknown", "/lang status", "/lang xx", "/kernel", "/acp", "/hosted-share", "/share hosted", "/config-import", "/share import", "/add-dir", "/feedback"]) store.sendPrompt(command);
  if (writes.length) throw new Error(`unexpected action: ${writes.join()}`);
  if (store.executeSlashCommand("/migrate unknown") || !store.executeSlashCommand("/migrate codex") ||
      store.migrations().length !== 1 || store.migrations()[0].source !== "codex") throw new Error("migration source");
  store.quotedText.set("quoted");
  if (store.sendPrompt("/feedback private") || writes.length) throw new Error("quoted feedback sent");
  store.quotedText.set(null);
  store.draft.set("/feedback private");
  if (store.sendPrompt() || store.draft() !== "/feedback private" || writes.join() !== "sessions/recordFeedback") throw new Error("feedback receipt missing");
  store.draft.set("");
  if (!store.executeSlashCommand("/lang zh") || store.settings().lang !== "zh-CN") throw new Error("language alias");
  const item = { id: "sample", role: "user", text: "", attachments: [
    { id: "sunset", mediaType: "image/png", name:"sunset.png", sizeBytes:199, width:64, height:36, path:null },
  ], dshUiBlocks: [], dshAppBlocks: [] } as unknown as TranscriptItem;
  const expanded = signal("");
  return <TranscriptRow entry={() => ({ kind:"content", id:"sample", seq:1, item })} columns={() => 78} store={store}
    isExpanded={key => expanded() === key} toggle={key => expanded.set(expanded() === key ? "" : key)}
    failureHint={() => false} onTrajectory={() => {}} />;
});
