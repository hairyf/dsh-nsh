export type SshLatency = number | "measuring" | "timeout" | "unavailable" | "reconnecting";
export type SshStatus = { latencyMs: number } | { busy: true };

// The bars and the tooltip always describe the same completed SSH round trip.
export function signalBars(value: SshLatency | undefined) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return 0;
  if (value <= 60) return 4;
  if (value <= 150) return 3;
  if (value <= 300) return 2;
  return 1;
}

type Schedule = (ms: number, run: () => void) => () => void;
const schedule: Schedule = (ms, run) => {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
};

export function monitorLatency(
  request: () => Promise<SshStatus>,
  update: (value: SshLatency) => void,
  after: Schedule = schedule,
) {
  let stopped = false;
  let cancel: () => void = () => {};
  let expire: () => void = () => {};
  function publish(value: SshLatency) {
    expire();
    // A busy editor must not keep an old measurement on screen indefinitely.
    if (typeof value === "number" || value === "measuring") {
      expire = after(30000, () => update("unavailable"));
    }
    update(value);
  }
  async function sample() {
    let delay = 10000;
    let late = false;
    // Never cancel an in-flight SSH exchange to update the display. Its reply
    // must be consumed before another request may use this channel.
    cancel = after(5000, () => {
      late = true;
      publish("timeout");
    });
    try {
      const status = await request();
      if (stopped || late) return;
      if ("busy" in status && status.busy) {
        delay = 2000;
      } else if ("latencyMs" in status && signalBars(status.latencyMs)) {
        publish(status.latencyMs);
      } else {
        publish("unavailable");
      }
    } catch {
      if (!stopped && !late) publish("unavailable");
    } finally {
      cancel();
      if (!stopped) cancel = after(delay, () => void sample());
    }
  }
  publish("measuring");
  void sample();
  return () => {
    stopped = true;
    cancel();
    expire();
  };
}
