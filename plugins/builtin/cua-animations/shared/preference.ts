import type { DshStore } from "../../../../client/shared/app-store";

type Host = Pick<DshStore, "requestAsync">;

interface Namespace {
  ns: string;
  revision: number;
  value: { enabled: boolean; blockAnimations: boolean };
}

interface Settings {
  writable: boolean;
  namespaces: Namespace[];
}

export interface AnimationPreference {
  visible: boolean;
  writable: boolean;
  revision: number;
}

const namespace = "ui-cua";

function decode(view: Namespace, writable: boolean): AnimationPreference {
  if (
    view?.ns !== namespace ||
    !Number.isSafeInteger(view.revision) ||
    typeof view.value?.blockAnimations !== "boolean"
  )
    throw new Error("Invalid animation preference");
  return { visible: !view.value.blockAnimations, writable, revision: view.revision };
}

export async function loadAnimationPreference(host: Host): Promise<AnimationPreference | null> {
  const settings = await host.requestAsync<Settings>("dsh/rpc", { method: "settings/describe", args: {} });
  const view = settings.namespaces.find((item) => item.ns === namespace);
  if (!view?.value?.enabled) return null;
  const available = await host.requestAsync<boolean>("dsh/rpc", { method: "cuaAccess/animationsAvailable", args: {} });
  if (available !== true) return null;
  return decode(view, settings.writable === true);
}

export async function saveAnimationPreference(
  host: Host,
  preference: AnimationPreference,
  visible: boolean,
): Promise<AnimationPreference> {
  if (!preference.writable) throw new Error("Read-only profile");
  const view = await host.requestAsync<Namespace>("dsh/rpc", {
    method: "settings/mutate",
    args: {
      ns: namespace,
      expectedRevision: preference.revision,
      ops: [{ op: "set", path: ["blockAnimations"], value: !visible }],
    },
  });
  const saved = decode(view, preference.writable);
  if (!view.value.enabled || saved.visible !== visible)
    throw new Error("Animation preference not applied");
  return saved;
}
