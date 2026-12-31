import { cleanup, computed, signal, Text, View } from "nsh";
import { dialogText, resizableHandle, toastTitle } from "../../../../../client/components/gallery-ui";
import type { SidebarPluginPageProps } from "../../../../../client/inject/app-types";
import { isForgeRowActive, reviewPanelActive } from "../../shared/components";
import { panel } from "./remote";
import { ReviewList } from "./list";
import { ReviewDetail, type ReviewState } from "./detail";

export function ReviewsPage(props: SidebarPluginPageProps) {
  const { store } = props;
  const providers = computed(() => ["github", "gitlab"].filter(name => isForgeRowActive(store, "forge-" + name)));
  const owner = computed(() => JSON.stringify([store.deviceScope(), store.runtime().dshPid, ...providers()]));
  return <Each of={store.engineReady() && reviewPanelActive(store) ? [owner()] : []} key={key => key}>
    {() => <Workspace {...props} providers={providers()} />}
  </Each>;
}

function Workspace(props: SidebarPluginPageProps & { providers: string[] }) {
  const remote = panel(props.store);
  const { t } = remote;
  const reviews = new Map<string, ReviewState>();
  const selected = signal("");
  const hidden = signal(false);
  const contentWidth = signal(0);
  const narrow = () => props.compact || contentWidth() <= 880;
  const now = signal(Date.now());
  const timer = setInterval(() => now.set(Date.now()), 60000);
  cleanup(() => clearInterval(timer));
  const list = () => !selected() || (!hidden() && !narrow());
  return (
    <View testID="forge-review-page" onLayout={({ bounds }) => contentWidth.set(bounds.size.width)}
      style={{ flex: 1, flexDirection: "row", minHeight: 0 }}>
      <View style={{ display: list() ? "flex" : "none", flexDirection: "column", width: narrow() ? "100%" : 320 }}>
        <ReviewList remote={remote} providers={props.providers} selected={selected()} select={selected.set}
          now={now()} configure={props.openConfiguration} />
      </View>
      <If when={list() && !narrow()}><View class={resizableHandle.across} /></If>
      <If when={!selected() && !narrow()}>
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 4, padding: 16 }}>
          <Text style={toastTitle()}>{t("选择一个变更请求", "Select a change request")}</Text>
          <Text style={{ ...dialogText(), textAlign: "center" }}>{t("从左侧列表选择，或在搜索框粘贴变更请求链接。", "Choose one from the list, or paste a change request link into the search box.")}</Text>
        </View>
      </If>
      <Each of={selected() ? [selected()] : []} key={url => url}>
        {url => <ReviewDetail url={url()} remote={remote} providers={props.providers} now={now()} narrow={narrow()}
          reviews={reviews} hidden={hidden()} toggleList={() => hidden.update(value => !value)}
          back={() => selected.set("")} configure={props.openConfiguration} openSession={props.openSession} />}
      </Each>
    </View>
  );
}
