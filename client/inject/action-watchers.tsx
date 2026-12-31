import type { DshStore } from "../shared/app-store";
import { watchActions } from "./actions";
import { dynamicActions } from "./dynamic";

export function ActionWatchers(props: { store: DshStore }) {
  return (
    <Each of={dynamicActions.rows(props.store)}>
      {(row) => {
        const { item, order } = row();
        watchActions(props.store, item, order);
        return null;
      }}
    </Each>
  );
}
