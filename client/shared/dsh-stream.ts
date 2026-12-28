import type { DshStore } from "./app-store";

/** Keep a single outstanding read and close even if disposal races the Host handshake. */
export function watchDsh<T>(
  store: Pick<DshStore, "requestAsync">,
  method: string,
  args: Record<string, unknown>,
  next: (value: T) => void,
  error: (message: string) => void,
) {
  let disposed = false;
  let id: string | undefined;
  const close = () => {
    disposed = true;
    if (!id) return;
    void store.requestAsync("dsh/streamClose", { id }).catch(() => {});
    id = undefined;
  };
  async function follow() {
    try {
      id = await store.requestAsync<string>("dsh/streamOpen", { method, args });
      while (!disposed) {
        const { items } = await store.requestAsync<{ items: T[] }>("dsh/streamRead", { id });
        for (const value of items) {
          if (disposed) return;
          next(value);
        }
      }
    } catch (cause) {
      if (!disposed) error(cause instanceof Error ? cause.message : String(cause));
    } finally {
      close();
    }
  }
  void follow();
  return close;
}
