import type { DshStore } from "../../../../../client/shared/app-store";
import type { LiveControl, LiveFrame, LiveStart } from "./types";

export function realtimeSession(
  store: Pick<DshStore, "requestAsync">,
  requestId: string,
  frame: (update: LiveFrame) => void,
  fail: (reason: unknown) => void,
) {
  let closed = false;
  let stopping: Promise<void> = Promise.resolve();
  let timer: number;
  let controls = Promise.resolve();
  const release = () => store.requestAsync<void>("voice/liveStop", { requestId }).catch(() => {});
  function stop() {
    if (closed) return stopping;
    closed = true;
    clearTimeout(timer);
    stopping = release();
    return stopping;
  }
  function failed(reason: unknown) {
    if (closed) return;
    stop();
    fail(reason);
  }
  async function poll() {
    if (closed) return;
    try {
      const update = await store.requestAsync<LiveFrame>("voice/livePoll", { requestId });
      if (closed) return;
      frame(update);
      if (!closed) timer = setTimeout(() => void poll(), 100);
    } catch (e) {
      failed(e);
    }
  }
  async function start(config: LiveStart) {
    if (closed) return;
    try {
      const ok = await store.requestAsync<boolean>("voice/liveStart", { ...config, requestId });
      if (closed) return void release();
      if (ok !== true) throw Error("Voice session unavailable");
      void poll();
    } catch (e) {
      failed(e);
    }
  }
  function control(action: LiveControl) {
    // A release can arrive before the press has crossed the device connection.
    controls = controls
      .then(async () => {
        if (closed) return;
        const ok = await store.requestAsync<boolean>("voice/liveControl", { requestId, action });
        if (ok !== true) throw Error("Voice control unavailable");
      })
      .catch(failed);
  }
  return { start, control, stop };
}
