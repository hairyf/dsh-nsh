import { cleanup, computed, keymap, signal, View } from "nsh";
import { Button, Card, CommandKeys } from "../../components/gallery-ui";
import type { ShortcutSpec } from "../../shared/keymap-config";
import {
  APP_SHORTCUTS,
  appShortcuts,
  recordedShortcut,
  shortcutAvailable,
  shortcutRecording as recording,
} from "../config/shortcuts";
import { Actions, Note, Page, type PageProps, SettingsRow, translator } from "./layout";

export function ShortcutsPage(p: PageProps) {
  const t = translator(p.store);
  const keys = computed(() => appShortcuts(p.store.settings().shortcuts));
  cleanup(() => recording.set(""));
  const notice = signal("");
  const label = (spec: ShortcutSpec) => t(spec.labelZh, spec.labelEn);
  const changed = (spec: ShortcutSpec) => keys()[spec.id] !== spec.defaultKey;
  const edit = (id: string) => {
    notice.set("");
    recording.set(id);
  };
  const save = (shortcuts: Record<string, string>) => {
    edit("");
    if (!p.store.updateSettings({ shortcuts }))
      notice.set(t("无法保存快捷键", "Could not save shortcuts"));
  };
  const assign = (spec: ShortcutSpec, chord: string) => {
    if (!shortcutAvailable(chord)) {
      notice.set(t("该组合键不可用，请换一个。", "That combination is unavailable. Try another."));
      return;
    }
    const conflict = APP_SHORTCUTS.find(
      (other) => other.id !== spec.id && keymap.label(keys()[other.id]) === keymap.label(chord),
    );
    if (conflict) {
      notice.set(
        t("快捷键已用于“" + label(conflict) + "”", "Shortcut already used by " + label(conflict)),
      );
      return;
    }
    save({ [spec.id]: chord });
  };
  return (
    <Page
      id="settings-shortcuts"
      compact={p.compact}
      title={t("快捷键", "Shortcuts")}
      actions={
        <If when={APP_SHORTCUTS.some(changed)}>
          <Button
            testID="shortcut-reset-all"
            label={t("全部重置", "Reset all")}
            variant="ghost"
            size="small"
            onPress={() =>
              save(Object.fromEntries(APP_SHORTCUTS.map((spec) => [spec.id, spec.defaultKey])))
            }
          />
        </If>
      }
    >
      <If when={notice()}>
        <Note text={notice()} error />
      </If>
      <Card title={t("应用操作", "App actions")} flush>
        <Each of={APP_SHORTCUTS} key={(spec) => spec.id}>
          {(spec, index) => (
            <SettingsRow first={index() === 0} label={label(spec())}>
              <Actions>
                <If
                  when={recording() === spec().id}
                  else={
                    <>
                      <CommandKeys label={keymap.label(keys()[spec().id])} />
                      <Button
                        testID={"shortcut-change-" + spec().id}
                        label={t("更改", "Change")}
                        variant="ghost"
                        size="small"
                        onPress={() => edit(spec().id)}
                      />
                      <If when={changed(spec())}>
                        <Button
                          testID={"shortcut-reset-" + spec().id}
                          label={t("重置", "Reset")}
                          variant="ghost"
                          size="small"
                          onPress={() => assign(spec(), spec().defaultKey)}
                        />
                      </If>
                    </>
                  }
                >
                  <View
                    testID={"shortcut-recorder-" + spec().id}
                    focusable
                    captureKeys="all"
                    ref={(node) =>
                      queueMicrotask(() => {
                        if (recording() === spec().id) node?.focus();
                      })
                    }
                    onBlur={() => {
                      if (recording() === spec().id) edit("");
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") return edit("");
                      const chord = recordedShortcut(event);
                      if (chord) assign(spec(), chord);
                    }}
                  >
                    <CommandKeys label={t("按下组合键…", "Press shortcut…")} />
                  </View>
                  <Button
                    label={t("取消", "Cancel")}
                    variant="ghost"
                    size="small"
                    onPress={() => edit("")}
                  />
                </If>
              </Actions>
            </SettingsRow>
          )}
        </Each>
      </Card>
    </Page>
  );
}
