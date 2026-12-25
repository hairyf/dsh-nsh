import { signal, View } from "nsh";
import type { DshStore } from "../../../shared/app-store";
import { CELL_HEIGHT, CELL_WIDTH } from "../config";
import { TraceView } from "../side-panel/trace-panel";
import { localized } from "../utils/locale";

export function TrajectoryScene(props: {
  store: DshStore; columns: () => number; rows: () => number; onBack: () => void;
}) {
  const t = (en: string, zh: string) => localized(props.store.settings().lang, en, zh);
  // A notice may share the shell with this page. Budget only the actual frame.
  const height = signal(props.rows());
  return <View testID="tui-trajectory-scene" class="flex-1 bg-background overflow-hidden"
    style={{ paddingHorizontal: CELL_WIDTH }} onLayout={event => height.set(Math.max(1, Math.floor(event.bounds.size.height / CELL_HEIGHT)))}>
    <Each of={[props.store.transcript().sessionId]} key={session => session}>{() => (
      <TraceView store={props.store} t={t} width={() => props.columns() - 2} rows={height} onBack={props.onBack} />
    )}</Each>
  </View>;
}
