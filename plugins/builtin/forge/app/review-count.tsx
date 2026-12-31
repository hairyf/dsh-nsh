import { computed, effect, lifecycle, signal, View } from "nsh";
import { Badge } from "../../../../client/components/gallery-ui";
import type { DshStore } from "../../../../client/shared/app-store";
import { watchDsh } from "../../../../client/shared/dsh-stream";
import { reviewPanelActive } from "../shared/components";

export function ReviewCount(props: { store: DshStore; rail: boolean }) {
  const { store } = props;
  const count = signal(0);
  const owner = computed(() => store.engineReady() && reviewPanelActive(store) && lifecycle() !== "background"
    ? JSON.stringify([store.deviceScope(), store.runtime().dshPid]) : "");
  effect(() => {
    count.set(0);
    if (!owner()) return;
    return watchDsh<{ reviewRequested: number | null }>(
      store,
      "forgePanel/reviewCount",
      {},
      (frame) => count.set(frame.reviewRequested ?? 0),
      () => count.set(0),
    );
  });
  return <If when={count() > 0}>
    <View style={props.rail ? { position: "absolute", top: 0, right: 0 } : {}}>
      <Badge label={count() > 99 ? "99+" : String(count())} />
    </View>
  </If>;
}
