/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/hooks/use-ticket-sessions.tsx */
import { useDshContext } from "./use-dsh-context";

export function useTicketSessions(): () => ReadonlyMap<string, string> {
  const ctx = useDshContext();
  return () => {
    const map = new Map<string, string>();
    for (const s of ctx.store.sessions()) {
      if (s?.id && !s.archived) map.set(s.id, s.id);
    }
    return map;
  };
}
