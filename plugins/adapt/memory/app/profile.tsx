import {
  computed,
  effect,
  lifecycle,
  linkedSignal,
  platform,
  reduceMotion,
  signal,
  Text,
  View,
  type Size,
} from "nsh";
import { Button } from "nsh/base";
import { Dot, Line, Plot } from "nsh/base/plot";
import { Tool, feedback } from "../../../../client/app/features/sessions/controls";
import { Icon, Tip, alpha, colors, toastText } from "../../../../client/components/gallery-ui";
import { labels, type Memory, type Translate } from "../controller";
import { advance, createGraph, constrain, curve, type ProfileNode } from "./profile-graph";

type Props = {
  rows: Memory[];
  expanded: boolean;
  toggle: () => void;
  t: Translate;
  open: (row: Memory) => void;
  search: (tag: string) => void;
  paused: boolean;
};

export function Profile(p: Props) {
  const size = signal<Size | undefined>(undefined);
  return (
    <View
      testID="memory-profile"
      class={p.expanded ? "group" : "group rounded-lg border border-border"}
      style={{ flex: 1, overflow: "hidden" }}
    >
      <View
        style={{ flex: 1 }}
        onLayout={({ bounds }) => {
          const { width, height } = bounds.size;
          if (
            width >= 120 &&
            height >= 100 &&
            (width !== size()?.width || height !== size()?.height)
          )
            size.set(bounds.size);
        }}
      >
        <If when={size()}>{(bounds) => <Network {...p} size={bounds()} />}</If>
      </View>
      <View
        class={
          platform.desktop ? "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100" : ""
        }
        style={{ position: "absolute", top: 6, right: 6 }}
      >
        <Tool
          name={p.expanded ? "restore-pane" : "maximize-pane"}
          testID="memory-expand-profile"
          label={
            p.expanded
              ? p.t("退出全屏", "Exit full screen")
              : p.t("全屏查看画像", "Full screen profile")
          }
          onPress={p.toggle}
        />
      </View>
    </View>
  );
}

function Network(p: Props & { size: Size }) {
  const graph = computed(() => createGraph(p.rows, p.size));
  const revision = signal(0);
  const held = linkedSignal(() => {
    graph();
    return -1;
  });
  const hover = linkedSignal(() => {
    graph();
    return -1;
  });
  const focus = () => (held() >= 0 ? held() : hover());
  const frame = computed(() => {
    revision();
    return graph().nodes.map((node) => ({ ...node }));
  });
  const visible = (i: number) => focus() < 0 || focus() === i || frame()[i].neighbors.has(focus());

  effect(() => {
    const model = graph();
    if (p.paused || lifecycle() !== "active" || reduceMotion()) return;
    // The graph is settled before first paint. Edges and labels always share a
    // snapshot, without chart enter/update interpolation from stale coordinates.

    let elapsed = 0;
    const timer = setInterval(() => {
      elapsed += 1 / 24;
      advance(model, held(), elapsed);
      revision.update((n) => n + 1);
    }, 1000 / 24);
    return () => clearInterval(timer);
  });
  const links = computed(() =>
    graph().links.map((link) => ({
      points: curve(frame()[link.source], frame()[link.target], link, graph().height),
      opacity:
        focus() < 0 ? 0.12 : focus() === link.source || focus() === link.target ? 0.4 : 0.045,
    })),
  );
  const dots = computed(() =>
    frame().map((node, i) => ({
      x: node.x,
      y: graph().height - node.y,
      r: node.radius,
      tone: !visible(i) ? "dim" : node.row ? "record" : "tag",
    })),
  );
  let startX = 0,
    startY = 0;
  function stop() {
    held.set(-1);
    hover.set(-1);
  }
  function caption(node: ProfileNode) {
    if (node.row) return labels(p.t)[node.row.kind] + " · " + node.label.slice(0, 80);
    return node.tag ? p.t("搜索标签", "Search tag") + " · " + node.tag : p.t("用户", "User");
  }
  return (
    <View style={{ flex: 1 }}>
      <Plot
        testID="memory-network"
        accessibilityLabel={p.t("记忆关系图", "Memory graph")}
        data={dots()}
        x="x"
        y="y"
        xScale={{ type: "linear", domain: [0, graph().width] }}
        yScale={{ type: "linear", domain: [0, graph().height] }}
        colorScale={{
          type: "ordinal",
          domain: ["record", "tag", "dim"],
          range: [colors.text, colors.muted, colors.faint],
        }}
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: 0,
          bottom: 0,
          pointerEvents: "none",
        }}
      >
        <Each of={links()}>
          {(line) => (
            <Line
              data={line().points}
              x="x"
              y="y"
              curve="linear"
              style={{ stroke: alpha(colors.text, line().opacity), strokeWidth: 1 }}
              hoverDotClass="hidden"
            />
          )}
        </Each>
        <Dot
          value="y"
          r="r"
          color="tone"
          style={{ stroke: colors.background, strokeWidth: 2 }}
          hoverDotClass="hidden"
        />
      </Plot>
      <Each of={frame()} key={(node) => node.key}>
        {(node, i) => (
          <View
            style={{
              position: "absolute",
              left: node().x - node().width / 2,
              top: node().y - (i() ? 12 : 22),
              width: node().width,
              height: 44,
              opacity: visible(i()) ? 1 : 0.32,
              cursor: held() === i() ? "grabbing" : "grab",
            }}
            onMouseEnter={() => hover.set(i())}
            onMouseLeave={() => hover.set(-1)}
            onTouchStart={(e) => {
              startX = e.pageX - node().x;
              startY = e.pageY - node().y;
            }}
            onMoveShouldSetResponder={(_, g) => Math.hypot(g.dx, g.dy) > 3}
            onResponderGrant={() => {
              held.set(i());
              return true;
            }}
            onResponderMove={(e) => {
              const model = graph();
              const drag = model.nodes[i()];
              drag.x = e.pageX - startX;
              drag.y = e.pageY - startY;
              constrain(drag, model);
              if (reduceMotion()) advance(model, i(), 0);
              revision.update((n) => n + 1);
            }}
            onResponderRelease={stop}
            onResponderTerminate={stop}
          >
            <If
              when={i() === 0}
              else={
                <Button
                  testID={"memory-node-" + node().key}
                  accessibilityLabel={caption(node())}
                  tooltip={<Tip label={caption(node())} />}
                  style={{ flex: 1, paddingTop: 22, alignItems: "center" }}
                  activeStyle={feedback().activeStyle}
                  focusVisibleStyle={feedback().focusVisibleStyle}
                  onPress={() => {
                    const { tag, row } = node();
                    if (row) p.open(row);
                    else if (tag) p.search(tag);
                  }}
                >
                  <Text
                    class="bg-background"
                    style={{
                      ...toastText(),
                      color: node().row ? colors.text : colors.muted,
                      numberOfLines: 1,
                      maxWidth: "100%",
                    }}
                  >
                    {node().label}
                  </Text>
                </Button>
              }
            >
              <View
                testID="memory-profile-user"
                accessibilityLabel={caption(node())}
                style={{ flex: 1, alignItems: "center", justifyContent: "center" }}
              >
                <Icon name="person" size={40} tint={colors.text} />
              </View>
            </If>
          </View>
        )}
      </Each>
    </View>
  );
}
