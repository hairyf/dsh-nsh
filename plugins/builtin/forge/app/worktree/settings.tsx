import { computed, effect, linkedSignal, signal, Text, View } from "nsh";
import { Switch } from "nsh/base";
import {
  Button,
  buttonLabel,
  Caption,
  RowLabel,
  switchHitSlop,
  switchLook,
} from "../../../../../client/components/gallery-ui";
import type { DshStore } from "../../../../../client/shared/app-store";
import { worktreeText } from "./locale";

interface Retention {
  ns: string;
  revision: number;
  value: { retainOnArchive: boolean };
}

interface Description {
  writable: boolean;
  namespaces: Retention[];
}

const valid = (view?: Retention): view is Retention =>
  view?.ns === "worktree" &&
  Number.isSafeInteger(view.revision) &&
  typeof view.value?.retainOnArchive === "boolean";

export function WorktreeSettings(props: { store: DshStore }) {
  const { store } = props;
  const t = worktreeText(store);
  const owner = computed(() =>
    store.runtime().connected
      ? JSON.stringify([store.deviceScope(), store.runtime().dshPid])
      : null,
  );
  const current = linkedSignal((): Retention | null => {
    owner();
    return null;
  });
  const writable = signal(false);
  const draft = signal(false);
  const pending = linkedSignal(() => !!owner());
  const error = linkedSignal((): boolean => {
    owner();
    return false;
  });
  const dirty = () => !!current() && draft() !== current()?.value.retainOnArchive;
  const look = switchLook(draft);
  let generation = 0;

  async function load(recover = false, initial = false) {
    const id = ++generation;
    if (!initial) pending.set(true);
    try {
      const settings = await store.requestAsync<Description>("dsh/rpc", {
        method: "settings/describe",
        args: {},
      });
      if (id !== generation) return;
      const view = settings.namespaces.find(valid);
      current.set(view ?? null);
      writable.set(settings.writable === true);
      if (!recover && view) draft.set(view.value.retainOnArchive);
      error.set(recover && dirty());
    } catch {
      if (id === generation) current.set(null);
    } finally {
      if (id === generation) pending.set(false);
    }
  }

  effect(() => {
    if (owner()) void load(false, true);
    return () => {
      generation++;
    };
  });

  async function save() {
    const view = current();
    if (!view || !writable() || !dirty() || pending()) return;
    const id = ++generation;
    pending.set(true);
    error.set(false);
    try {
      const saved = await store.requestAsync<Retention>("dsh/rpc", {
        method: "settings/mutate",
        args: {
          ns: view.ns,
          expectedRevision: view.revision,
          ops: [{ op: "set", path: ["retainOnArchive"], value: draft() }],
        },
      });
      if (id !== generation) return;
      if (!valid(saved) || saved.value.retainOnArchive !== draft())
        throw Error("Invalid worktree settings receipt");
      current.set(saved);
    } catch {
      if (id === generation) await load(true);
    } finally {
      if (id === generation) pending.set(false);
    }
  }

  return (
    <View style={{ gap: 12 }}>
      <If
        when={!!current()}
        else={
          <If when={!pending()}>
            <Caption label={t("settings.unavailable")} />
            <If when={!!owner()}>
              <View style={{ alignSelf: "flex-start" }}>
                <Button
                  variant="secondary"
                  size="small"
                  label={t("bases.retry")}
                  onPress={() => void load()}
                />
              </View>
            </If>
          </If>
        }
      >
        <View style={{ flexDirection: "row", alignItems: "center", gap: 24, paddingVertical: 12 }}>
          <RowLabel
            label={t("settings.retainOnArchive.title")}
            detail={t("settings.retainOnArchive.description")}
          />
          <Switch
            testID="forge-worktree-retain"
            accessibilityLabel={t("settings.retainOnArchive.title")}
            checked={draft()}
            disabled={pending() || !writable()}
            onChange={({ checked }) => {
              error.set(false);
              draft.set(checked);
            }}
            hitSlop={switchHitSlop()}
            thumbClass={look.thumbClass}
            thumbStyle={look.thumbStyle}
            trackClass={look.trackClass}
            trackStyle={look.trackStyle}
          />
        </View>
        <If when={!writable()}>
          <Caption label={t("settings.readOnly")} />
        </If>
        <If when={error()}>
          <Text role="alert" style={buttonLabel("danger")}>
            {t("settings.saveFailed")}
          </Text>
        </If>
        <If when={writable()}>
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
            <If when={dirty()}>
              <Button
                size="small"
                variant="ghost"
                label={t("nameDialog.cancel")}
                disabled={pending()}
                onPress={() => {
                  draft.set(current()!.value.retainOnArchive);
                  error.set(false);
                }}
              />
            </If>
            <Button
              testID="forge-worktree-save"
              size="small"
              label={t(pending() ? "settings.saving" : "settings.save")}
              disabled={pending() || !dirty()}
              onPress={() => void save()}
            />
          </View>
        </If>
      </If>
    </View>
  );
}
