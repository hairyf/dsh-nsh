/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/overview/components/graph.tsx */
import { DialogNotice } from "../../../../../../../client/app/ui/notice-toast";
import { signal, Text, View } from "nsh";
import { createQuery } from "nsh-query";
import { getApiSupermeshEdge, getApiSupermeshGroup, getApiSupermeshNode } from "../../../apis";
import { Empty } from "../../../components/empty";
import { AgentIcon, MinimizeIcon } from "../../../components/icons";
import { backdrop, colors, Dialog, keys, Press } from "../../../components/primitives";
import { useActions, useStore } from "../../../hooks/use-store";
import { useTranslation } from "../../../hooks/use-translation";
import { GraphCanvas } from "./graph-canvas";
import { layoutGraph } from "./graph-layout";

function GraphCardContent(props: {
  fullscreen: boolean;
  onToggleExpand: (stackKey: string) => void;
  expanded: ReadonlySet<string>;
  onCloseFullscreen: () => void;
}) {
  const { t } = useTranslation();
  const nodesQuery = createQuery(() => ({
    queryKey: keys.node,
    queryFn: () => getApiSupermeshNode(),
    refetchInterval: 15_000,
  }));
  const edgesQuery = createQuery(() => ({
    queryKey: keys.edge,
    queryFn: () => getApiSupermeshEdge(),
    refetchInterval: 15_000,
  }));
  const groupsQuery = createQuery(() => ({
    queryKey: keys.group,
    queryFn: () => getApiSupermeshGroup(),
    refetchInterval: 15_000,
  }));

  const laid = () =>
    nodesQuery.data
      ? layoutGraph(
          { nodes: nodesQuery.data, edges: edgesQuery.data ?? [], groups: groupsQuery.data ?? [] },
          props.expanded,
        )
      : { nodes: [], edges: [], containers: [] };

  return (
    <View
      style={{
        flex: props.fullscreen ? 1 : undefined,
        overflow: "hidden",
        borderRadius: props.fullscreen ? 0 : 16,
        borderWidth: props.fullscreen ? 0 : 1,
        borderColor: colors.border,
        backgroundColor: colors.surface,
      }}
    >
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 12,
          borderBottomWidth: 1,
          borderBottomColor: colors.border,
          paddingHorizontal: 20,
          paddingVertical: 10,
        }}
      >
        <View style={{ minWidth: 0, flex: 1, gap: 2 }}>
          <Text style={{ fontSize: 13, fontWeight: "500", color: colors.text }}>
            {t("graphTitle")}
          </Text>
          <Text style={{ fontSize: 12, lineHeight: 18, color: colors.faint }}>
            {t("graphDescription")}
          </Text>
        </View>
        <If when={props.fullscreen && laid().nodes.length === 0}>
          <Press
            accessibilityLabel={t("graphExitFullscreen")}
            onPress={props.onCloseFullscreen}
            style={{
              width: 30,
              height: 30,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: colors.border,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <MinimizeIcon width={15} height={15} color={colors.text} />
          </Press>
        </If>
      </View>

      <If
        when={!nodesQuery.error}
        else={
          <Empty
            style={{ flex: props.fullscreen ? 1 : undefined, minHeight: 420 }}
            title={t("graphUnavailable")}
            description={nodesQuery.error instanceof Error ? nodesQuery.error.message : t("graphUnavailableDescription")}
            icon={<AgentIcon width={28} height={28} color={colors.muted} />}
          />
        }
      >
        <If
          when={laid().nodes.length > 0}
          else={
            <Empty
              style={{ flex: props.fullscreen ? 1 : undefined, minHeight: 420 }}
              title={t(nodesQuery.isLoading ? "graphLoading" : "graphEmpty")}
              description={nodesQuery.isLoading ? undefined : t("graphEmptyDescription")}
              icon={<AgentIcon width={28} height={28} color={colors.muted} />}
            />
          }
        >
          <GraphCanvas
            nodes={laid().nodes}
            edges={laid().edges}
            groups={groupsQuery.data ?? []}
            containers={laid().containers}
            fullscreen={props.fullscreen}
            onToggleExpand={props.onToggleExpand}
          />
        </If>
      </If>
    </View>
  );
}

export function Graph() {
  const fullscreen = () => useStore(state => state.graph.fullscreen);
  const { setGraphFullscreen } = useActions();
  const expanded = signal<ReadonlySet<string>>(new Set());

  const toggleExpand = (stackKey: string) => {
    expanded.update((previous) => {
      const next = new Set(previous);
      if (next.has(stackKey)) next.delete(stackKey);
      else next.add(stackKey);
      return next;
    });
  };

  return (
    <>
      <If when={!fullscreen()}>
        <GraphCardContent
          fullscreen={false}
          expanded={expanded()}
          onToggleExpand={toggleExpand}
          onCloseFullscreen={() => setGraphFullscreen(false)}
        />
      </If>
      <Dialog
        open={fullscreen()}
        animation="fade"
        onOpenChange={({ open }) => {
          if (!open) setGraphFullscreen(false);
        }}
        backdropStyle={backdrop()}
        style={{
          margin: "auto",
          width: "96%",
          maxWidth: 1400,
          height: "90%",
          borderRadius: 16,
          borderWidth: 1,
          borderColor: colors.border,
          backgroundColor: colors.surface,
          overflow: "hidden",
          flexDirection: "column",
        }}
      >
        <If when={fullscreen()}>
          <GraphCardContent
            fullscreen={true}
            expanded={expanded()}
            onToggleExpand={toggleExpand}
            onCloseFullscreen={() => setGraphFullscreen(false)}
          />
        </If>
        <If when={fullscreen()}><DialogNotice /></If>
      </Dialog>
    </>
  );
}
