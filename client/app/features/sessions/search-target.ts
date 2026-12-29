import { signal } from "nsh";
import type { DshStore } from "../../../shared/app-store";
import type { SessionSearchHit } from "../../../shared/domain-types";

// A selection can precede the chat page mounting or its first snapshot.
// Only the classic transcript for the same store consumes it.
export type SearchTarget = { sessionId: string; query: string; hit?: SessionSearchHit };
const targets = new WeakMap<DshStore, ReturnType<typeof signal<SearchTarget | undefined>>>();

export function searchTarget(store: DshStore) {
  let target = targets.get(store);
  if (!target) {
    target = signal<SearchTarget | undefined>(undefined);
    targets.set(store, target);
  }
  return target;
}
