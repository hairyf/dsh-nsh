import { host, mount, signal, View } from "nsh";
import { ResizablePanel, ResizablePanelGroup } from "nsh/base";
import { colors } from "../../../client/components/gallery-ui";
import { DsBotRoot } from "../../../plugins/builtin/bot/app";
import { fixtureFrame, fixtureSidebar } from "../../../plugins/builtin/bot/tests/fixtures/settings-fixture";
import type { ModeFrameProps } from "../../../client/inject/app-types";
import { atlasStore } from "./atlas";

function TabletFrame(props: ModeFrameProps) {
  return (
    <View class="flex-1 bg-background">
      <ResizablePanelGroup axis="horizontal" disabled handleClass="w-1 bg-transparent">
        <ResizablePanel
          testID={props.ids?.sidebar}
          size={props.layout.width()}
          style={{ backgroundColor: colors.sidebar, paddingTop: 28, paddingBottom: 24 }}
        >
          <props.SidebarBody />
        </ResizablePanel>
        <ResizablePanel minSize={props.layout.minContentWidth}>
          <View class="flex-1" style={{ paddingTop: 28, paddingBottom: 24 }}>
            <props.Content />
          </View>
        </ResizablePanel>
      </ResizablePanelGroup>
      {props.Overlays && <props.Overlays />}
    </View>
  );
}

mount(() => {
  const tablet = host.params.tablet === true;
  const now = Date.now();
  const model = "deepseek/deepseek-v4-pro";
  const bots = [
    ["lead", "Aria", "Project lead", "blue", "star"],
    ["dev", "Finn", "Search", "green", "sprout"],
    ["qa", "Nova", "QA", "orange", "bear"],
    ["docs", "Atlas Docs", "Docs", "violet", "octopus"],
  ].map(([id, name, role, color, shape], i) => ({
    id,
    name,
    role,
    color,
    avatar: { shape },
    model,
    sessionId: `session-${id}`,
    main: !i,
    lastAt: now - (20 + i) * 60000,
    preview: [
      "Ready for review.",
      "Search is now 6× faster.",
      "All 12 tests passed.",
      "Release notes updated.",
    ][i],
  }));
  const rooms = ["Atlas Search", "Design reviews", "Release notes"].map((name, i) => ({
    id: String(i),
    name,
    sessionId: `room-${i}`,
    members: ["lead", "dev", "qa"],
    admin: "lead",
    mode: "admin",
    named: true,
    lastAt: now - (1 + i) * 60000,
    preview: ["Aria: Ready for review.", "Nova: Looks good.", "Finn: Notes are ready."][i],
  }));
  const lines = [
    ["", "How close are we to shipping the search update?"],
    ["lead", "Finn, can you share the benchmark results? Nova, please check the tricky cases."],
    [
      "dev",
      "**Repeat searches are 6× faster.**\n\nOn 50,000 documents, latency dropped from 48 ms to 8 ms. The new cache keeps just 256 entries.",
    ],
    [
      "qa",
      "**All 12 tests passed.**\n\n- Uppercase and lowercase queries agree\n- Extra spaces no longer affect results\n- Empty queries return no matches",
    ],
    ...(tablet
      ? []
      : [
          ["", "Did the ranking change?"],
          ["qa", "No. The top 10 results matched the baseline for every query."],
        ]),
    [
      "lead",
      tablet
        ? "I’ll add the benchmark results and a short summary to the release notes."
        : "Ready for review. I’ve included the benchmark results in the release notes.",
    ],
  ];
  const items = lines.map(([botId, text], seq) => ({
    kind: botId ? "post" : "user",
    botId,
    text,
    id: String(seq),
    seq,
    time: now - (lines.length - seq) * 60000,
    sessionId: "room-0",
  }));
  const data: Record<string, unknown> = {
    state: {
      bots,
      rooms,
      revision: 1,
      mainBotId: "lead",
      mainBotIds: ["lead"],
      prefs: { layout: "bubble" },
      models: [{ name: "DeepSeek V4 Pro", ref: model }],
      defaultModel: model,
      work: {
        approvals: [],
        rooms: tablet
          ? {
              "0": [
                {
                  botId: "lead",
                  speaking: true,
                  tool: "edit",
                  note: "Updating release notes",
                  since: now - 5000,
                },
              ],
            }
          : {},
      },
    },
    "room-chat": {
      roomId: "0",
      sessionId: "room-0",
      items,
      running: tablet,
      speaking: tablet ? "lead" : null,
    },
    notices: { boot: "atlas", seq: 0, reset: true, notices: [] },
    "session-page": { records: [] },
  };
  const store = atlasStore(data);
  const notification = signal<string[] | undefined>(["room", "0"]);
  const desktopSidebar = fixtureSidebar();
  const Frame = tablet ? TabletFrame : fixtureFrame({ store, compact: false });
  return (
    <DsBotRoot
      store={store}
      compact={false}
      scope="atlas"
      Frame={Frame}
      desktopSidebar={desktopSidebar}
      notificationPath={notification}
      consumeNotification={() => notification.set(undefined)}
      switchMode={() => {}}
    />
  );
});
