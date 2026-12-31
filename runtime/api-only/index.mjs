// The token provider handles /?token=… before route dispatch, independently of the HTML fallback.
export const name = "nsh-api-entry";
// Both DSH 0.3 (iOS) and 0.4 publish connection only after their authentication service is ready.
export const inject = ["webServer", "loader", "connection"];

function watchStartup(loader) {
  if (!loader.getTasks || !loader.entries) return;
  let previous;
  function report() {
    const tasks = loader.getTasks();
    if (previous?.length === tasks.length && tasks.every((task, i) => task === previous[i])) return;
    previous = tasks;
    let stage = "plugins";
    for (const entry of loader.entries()) {
      if (!entry._initTask && !entry.fiber?.inertia) continue;
      if (entry.options.id === "workspace") {
        stage = "workspace";
        break;
      }
      if (entry.options.id === "session-auto-resume") stage = "sessions";
    }
    console.log("\nnsh-api-progress: " + stage);
  }
  report();
  return setInterval(report, 1000);
}

export function apply(ctx) {
  const server = ctx.webServer;
  let active = true;
  let cancel;
  const timer = watchStartup(ctx.loader);
  ctx.effect(() => () => {
    active = false;
    clearInterval(timer);
    cancel?.();
  });
  // Awaiting inside apply would block the loader on this very plugin.
  const ready = ctx.get("appReady");
  const startup = ready?.onReady
    ? new Promise(resolve => { cancel = ready.onReady(resolve); })
    : ctx.loader.await();
  void startup.then(() => {
    if (!active) return;
    const origin = server.getOrigin();
    const entries = [];
    ctx.emit(server, "webserver/entry-url", origin, entries);
    const login = entries.find(entry => entry.label === "dsh web");
    if (!login) throw new Error("missing token provider");
    console.log("\nnsh-api-entry: " + login.url);
  }).catch(() => {
    if (active) console.error("nsh-api-entry: startup failed");
  }).finally(() => clearInterval(timer));
}
