import { mount } from "nsh";
import { Backend } from "dsh-native";
import { createDshStore } from "../../../shared/app-store";
import { Shell } from "./shell";

// A selected conversation without starting the runtime, creating a session
// on disk or depending on the machine's conversation history.
mount(() => {
  const store = createDshStore(new Backend());
  const sessionId = "detail-panel-test";
  store.activeSessionId.set(sessionId);
  store.transcript.update(t => ({ ...t, sessionId, title: "Panel motion" }));
  return <Shell store={store} />;
});
