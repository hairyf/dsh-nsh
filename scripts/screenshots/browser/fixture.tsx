import { mount, View } from "nsh";
import { browserCursor, BrowserHud } from "../../../client/app/features/browser/browser-hud";
import { BrowserTab } from "../../../client/app/features/workspace/launcher";
import type { DetailData } from "../../../client/app/features/workspace/parts";
import { colors } from "../../../client/components/gallery-ui";

const intention = "Check the search results";
const sessionId = "atlas";
const noop = () => {};

// Neither tab starts with a page. Only the permission tab receives a task,
// and the fixture never answers its prompt or performs a navigation.
function model(prompt: boolean): DetailData {
  return {
    t: (_zh: string, en: string) => en,
    store: {
      activeSessionId: () => sessionId,
      sessions: () => [{ id: sessionId, cwd: "/work/Atlas" }],
      transcript: () => ({ cwd: "/work/Atlas" }),
      runtime: () => ({ connected: true }),
      settings: () => ({ lang: "en" }),
      sending: () => false,
      overlay: () => null,
      requestAsync: async () => ({
        task: prompt
          ? {
              id: "atlas-check",
              sessionId,
              intention,
              action: "navigate",
              args: { url: "https://atlas.example/search" },
              expiresAt: Date.now() + 60_000,
            }
          : null,
      }),
    },
  } as unknown as DetailData;
}

mount(() => {
  const progress = {
    id: "step",
    childId: "child",
    text: "",
    pending: "",
    thinking: false,
    reasoning: false,
  };
  const cursor = browserCursor();
  cursor.describe(intention);
  cursor.move({ x: 0.36, y: 0.64, mode: "pointer", dark: true });
  return (
    <View style={{ flex: 1, backgroundColor: colors.surface }}>
      <View style={{ height: 108 }}>
        <BrowserTab
          model={model(true)}
          progress={null}
          url=""
          active={true}
          onAttach={noop}
          title={noop}
        />
      </View>
      <View style={{ height: 160 }}>
        <BrowserTab
          model={model(false)}
          progress={progress}
          url=""
          active={true}
          onAttach={noop}
          title={noop}
        />
      </View>
      <View style={{ height: 126 }}>
        <BrowserHud cursor={cursor} text={intention} />
      </View>
    </View>
  );
});
