import type { DshStore, ExtensionContext } from "@dsh-nsh/extensions";
import { createKernelPicker } from "./picker";

export type KernelPicker = ReturnType<typeof createKernelPicker>;
// App and TUI can wrap the store. Both retain the same deviceScope accessor.
const pickers = new WeakMap<object, KernelPicker>();

export function kernelFor(store: DshStore) {
  const picker = pickers.get(store.deviceScope ?? store);
  if (!picker) throw Error("Kernel picker is not mounted");
  return picker;
}

export function bindPicker(store: DshStore, picker: KernelPicker) {
  const owner = store.deviceScope ?? store;
  pickers.set(owner, picker);
  return () => {
    if (pickers.get(owner) !== picker) return;
    picker.invalidate();
    pickers.delete(owner);
  };
}

export function mountKernel(ctx: ExtensionContext) {
  const { store } = ctx;
  const picker = createKernelPicker(
    { requestAsync: ctx.request, showNotice: store.showNotice },
    () => store.activeSessionId() ?? null,
    () => store.settings().lang === "zh-CN",
    store.modelSelected,
    ctx.isActive,
  );
  ctx.on("dispose", bindPicker(store, picker));
  return picker;
}
