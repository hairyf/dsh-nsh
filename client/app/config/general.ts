import { setFontScale, signal, Storage } from "nsh";

export const defaultContentWidth = 760;
export const minimumContentWidth = 600;
export type CloseBehavior = "minimize_to_tray" | "quit" | "ask";
export const interfaceSizes = { compact: 12, small: 13, default: 14, medium: 15, large: 16 } as const;
export type InterfaceSize = keyof typeof interfaceSizes;
type General = { contentWidth: number; close: CloseBehavior; preventSleep: boolean; interfaceSize: InterfaceSize };
const defaults: General = { contentWidth: defaultContentWidth, close: "minimize_to_tray", preventSleep: false, interfaceSize: "default" };
const storageKey = "app.general";
export const general = signal(defaults);
export const generalError = signal<"load" | "save" | null>(null);
let writes = Promise.resolve();

function applyGeneral(next: General) {
  if (general().interfaceSize !== next.interfaceSize) {
    const size = interfaceSizes[next.interfaceSize];
    setFontScale(next.interfaceSize === "default" ? "system" : size / interfaceSizes.default);
  }
  general.set(next);
}

// A change made during the initial read wins only for that preference.
const pending: Partial<General> = {};
const loaded = Storage.getItem(storageKey).then(raw => {
  if (!raw) return;
  const saved = JSON.parse(raw) as Partial<General>;
  const width = saved.contentWidth;
  applyGeneral({
    interfaceSize: saved.interfaceSize && Object.hasOwn(interfaceSizes, saved.interfaceSize)
      ? saved.interfaceSize : defaults.interfaceSize,
    contentWidth: typeof width === "number" && Number.isFinite(width) && width >= minimumContentWidth
      ? Math.round(width) : defaultContentWidth,
    close: saved.close === "ask" || saved.close === "quit" ? saved.close : defaults.close,
    preventSleep: saved.preventSleep === true,
    ...pending,
  });
}).catch(() => generalError.set("load"));

export function updateGeneral(patch: Partial<General>) {
  Object.assign(pending, patch);
  applyGeneral({ ...general(), ...patch });
  writes = writes.then(async () => {
    await loaded;
    await Storage.setItem(storageKey, JSON.stringify(general()));
    generalError.set(null);
  }).catch(() => generalError.set("save"));
}
