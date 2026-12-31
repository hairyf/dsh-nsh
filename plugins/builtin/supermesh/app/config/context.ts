import { context } from "nsh";
import type { T } from "../locale";
import type { AppStore, AppStoreActions, AppStoreState } from "../store";
import type { ClientContext } from "../types/context";

export type { AppStore, AppStoreActions, AppStoreState };

export interface PluginContextValue {
  ctx: ClientContext;
  t: T;
  useStore: <S>(select: (state: AppStoreState) => S) => S;
  actions: AppStoreActions;
}

const DEFAULT_CONTEXT: PluginContextValue = {
  ctx: {} as ClientContext,
  t: ((key: string) => key) as T,
  useStore: (() => undefined) as any,
  actions: {} as AppStoreActions,
};

let activePluginContext: PluginContextValue | null = null;

export function bindPluginContext(value: PluginContextValue) {
  activePluginContext = value;
  return () => {
    if (activePluginContext === value) activePluginContext = null;
  };
}

export const PluginContext = context<PluginContextValue>(DEFAULT_CONTEXT);

export function readPluginContext(): PluginContextValue {
  try {
    const val = PluginContext();
    if (val && val !== DEFAULT_CONTEXT) return val;
  } catch {
    // Fallback when invoked outside synchronous component setup (e.g. lazy reactive thunk).
  }
  return activePluginContext ?? DEFAULT_CONTEXT;
}
