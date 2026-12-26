import { readPluginContext } from "../config/context";
import type { ClientContext } from "../types/context";

export function useDshContext(): ClientContext {
  return readPluginContext().ctx;
}
