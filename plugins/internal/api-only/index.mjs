// The token provider handles /?token=… before route dispatch, independently of the HTML fallback.
export const name = "nsh-api-entry";
export const inject = ["webServer", "loader", "connection:authentication"];

export function apply(ctx) {
  const server = ctx.webServer;
  let active = true;
  ctx.effect(() => () => { active = false; });
  // Awaiting inside apply would block the loader on this very plugin.
  void ctx.loader.await().then(() => {
    if (!active) return;
    const origin = server.getOrigin();
    const entries = [];
    ctx.emit(server, "webserver/entry-url", origin, entries);
    const login = entries.find(entry => entry.label === "dsh web");
    if (!login) throw new Error("missing token provider");
    console.log("nsh-api-entry: " + login.url);
  }).catch(() => {
    if (active) console.error("nsh-api-entry: startup failed");
  });
}
