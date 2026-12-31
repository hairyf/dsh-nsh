import type { DshStore } from "../shared/app-store";
import { startBuiltins } from "../inject/builtins";
import { entries } from "./tui.generated";

export function startTuiBuiltins(store: DshStore) {
  startBuiltins(store, entries);
}
