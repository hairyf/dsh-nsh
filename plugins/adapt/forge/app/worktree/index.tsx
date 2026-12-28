import { computed } from "nsh";
import type { DshStore } from "../../../../../client/shared/app-store";
import type { SessionSummary } from "../../../../../client/shared/domain-types";
import type { SessionHoverItem } from "../../../../../client/inject/app-types";
import { isForgeRowActive } from "../../components";
import { worktreeText } from "./locale";
import { branchLabel } from "./model";
import { WorktreeProgress } from "./progress";
import { worktreeSource } from "./source";
import { WorktreeToggle } from "./toggle";

function activeWorktree(store: DshStore) {
  return (
    store.engineReady() &&
    isForgeRowActive(store, "worktree") &&
    isForgeRowActive(store, "worktree-ui")
  );
}

export function worktreeHover(store: DshStore, session: SessionSummary): SessionHoverItem | null {
  const value = session.projectionValues?.sessionWorktree;
  if (!value || typeof value !== "object" || session.backend !== "dsh" || !activeWorktree(store))
    return null;
  const { branch, from, baseCommit } = value as Record<string, unknown>;
  if (typeof branch !== "string" || !branch) return null;
  const base =
    typeof from === "string"
      ? branchLabel(from)
      : from === null && typeof baseCommit === "string"
        ? baseCommit.slice(0, 7)
        : null;
  if (!base) return null;
  return { icon: "merge", label: branch, note: worktreeText(store)("list.worktreeFrom", { base }) };
}

function Dock(props: { store: DshStore }) {
  const source = worktreeSource(props.store);
  return (
    <Each of={[source.session()]} key={(session) => session ?? ""}>
      {() => (
        <>
          <If when={!!source.option()}>
            <WorktreeToggle source={source} />
          </If>
          <If when={!!source.state()}>
            <WorktreeProgress source={source} />
          </If>
        </>
      )}
    </Each>
  );
}

export function WorktreeDock(props: { store: DshStore }) {
  const { store } = props;
  const active = computed(() => activeWorktree(store));
  const owner = computed(() => JSON.stringify([store.deviceScope(), store.runtime().dshPid]));
  return (
    <Each of={active() ? [owner()] : []} key={(id) => id}>
      {() => <Dock store={store} />}
    </Each>
  );
}
