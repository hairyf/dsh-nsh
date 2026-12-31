import type { DshStore } from "../shared/app-store";
import { startBuiltins } from "../inject/builtins";
import { entries } from "./app.generated";

export const builtinModes = entries.flatMap((entry) => ("mode" in entry ? [entry.mode] : []));

export function startAppBuiltins(store: DshStore) {
  startBuiltins(store, entries);
}
