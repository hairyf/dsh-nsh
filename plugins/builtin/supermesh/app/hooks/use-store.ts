import { readPluginContext, type AppStoreActions, type AppStoreState } from "../config/context";

export function useStore<S>(select: (state: AppStoreState) => S): S {
  return readPluginContext().useStore(select);
}

export function useActions(): AppStoreActions {
  return readPluginContext().actions;
}
