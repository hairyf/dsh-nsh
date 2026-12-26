import { getBoundSupermeshStore } from "./apis";

/** Only explicit actions use the host toast. Query diagnostics and field validation stay local. */
export function reportFailure(message: string) {
  getBoundSupermeshStore()?.showNotice("Supermesh", message, "error");
}
