import { computed, effect, linkedSignal, reduceMotion, Text, View } from "nsh";
import type { DshStore } from "../../shared/app-store";
import { CELL_HEIGHT, CELL_WIDTH } from "../config";
import { working, workLine } from "../status/working";

export function WorkingLine(props: { store: DshStore; columns: () => number }) {
  const { store } = props;
  const work = computed(() =>
    working(store.conversation(), store.sending(), store.syncing(), store.syncError()),
  );
  const active = computed(() => !!work());
  const since = computed(() => (active() ? Date.now() : 0));
  const now = linkedSignal(since);
  effect(() => {
    if (!active()) return;
    const timer = setInterval(() => now.set(Date.now()), reduceMotion() ? 1000 : 140);
    return () => clearInterval(timer);
  });
  return (
    <If when={work()}>
      {(entry) => (
        <View
          testID="tui-working-line"
          style={{ flexShrink: 0, height: CELL_HEIGHT, paddingHorizontal: CELL_WIDTH }}
        >
          <Text
            class="text-xs font-mono text-foreground"
            style={{ numberOfLines: 1, lineHeight: CELL_HEIGHT }}
          >
            {workLine(
              entry(),
              store.settings().lang,
              Math.max(1, props.columns() - 2),
              Math.max(0, now() - (entry().started || since())),
              reduceMotion(),
            )}
          </Text>
        </View>
      )}
    </If>
  );
}
