import { signal, Storage } from "nsh";
import type { BuiltinManifest } from "./builtin-types";

type Control = { id: string; enabled(): boolean; toggle(): Promise<void> };

export function builtinPolicy(report: (message: string) => void) {
  const controls = new Map<string, Control>();
  const packages = new Map<string, Control>();
  const local: Control[] = [];
  function register(entry: BuiltinManifest, policy: "enabled" | "disabled") {
    const existing = controls.get(entry.id);
    if (existing) return existing;
    const key = "extensions.builtin." + entry.id;
    const enabled = signal(false);
    let writes = Storage.getItem(key)
      .then((value) => {
        enabled.set(value === null ? policy === "enabled" : value === "enabled");
      })
      .catch((error) => report(String(error)));
    function toggle() {
      writes = writes
        .then(async () => {
          const next = !enabled();
          await Storage.setItem(key, next ? "enabled" : "disabled");
          enabled.set(next);
        })
        .catch((error) => report(String(error)));
      return writes;
    }
    const control = { id: entry.id, enabled, toggle };
    controls.set(entry.id, control);
    for (const meta of entry.packages) packages.set(meta.packageName, control);
    if (!entry.packages.length) local.push(control);
    return control;
  }
  return { register, control: (name: string) => packages.get(name), local };
}
