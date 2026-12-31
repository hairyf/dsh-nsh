import { computed, signal, type JSX } from "nsh";
import { Dialog } from "../../../../../client/components/native/dialog";
import { Button, Command, type CommandItem } from "nsh/base";
import { SettingsTrigger } from "../../../../../client/app/features/providers/controls";
import { ModelTrigger } from "../../../../../client/app/ui/conversation-trigger";
import { DialogNotice } from "../../../../../client/app/ui/notice-toast";
import { modalEscape } from "../../../../../client/components/native/modal-escape";
import {
  backdrop,
  colors,
  commandClasses,
  CommandEmpty,
  CommandRow,
  Icon,
  type IconName,
} from "../../../../../client/components/gallery-ui";
import type { Translate } from "../contracts";

export type DialogChoice = CommandItem & { detail?: string; note?: string; icon?: IconName };

// Gallery CommandDemo's searchable dialog. Callers own the selection and any
// staged edits, including whether a backdrop press commits or discards them.
export function DialogSelect(p: {
  t: Translate;
  id: string;
  label: string;
  accessibilityLabel?: string;
  settings?: boolean;
  search?: string;
  disabled: boolean;
  busy: boolean;
  open: boolean;
  show: () => void;
  close: () => void;
  outside?: () => void;
  items: DialogChoice[];
  select: (id: string) => void;
  footer?: () => JSX.Element;
}) {
  const query = signal("");
  const search = () => p.search ?? p.t("输入关键词筛选", "Filter choices");
  const byId = computed(() => new Map(p.items.map((item) => [item.id, item])));
  const cancel = () => {
    if (!p.busy) p.close();
  };
  modalEscape(() => p.open, cancel, true);
  const show = () => {
    query.set("");
    p.show();
  };
  return (
    <>
      <If
        when={p.settings}
        else={
          <ModelTrigger
            dock
            field
            testID={p.id}
            label={p.label}
            accessibilityLabel={p.accessibilityLabel ?? p.label}
            disabled={p.disabled || p.busy}
            onPress={show}
          />
        }
      >
        <Button
          testID={p.id}
          accessibilityLabel={p.accessibilityLabel ?? p.label}
          disabled={p.disabled || p.busy}
          onPress={show}
        >
          <SettingsTrigger title={p.label} />
        </Button>
      </If>
      <If when={p.open}>
        <Dialog
          open
          animation="fade"
          backdropStyle={backdrop()}
          backdropTestID={p.id + "-backdrop"}
          closeOnEscape={!p.busy}
          closeOnBackdropPress={!p.busy}
          closeOnSwipe={!p.busy}
          style={{
            marginHorizontal: "auto",
            marginTop: "12%",
            width: 560,
            maxWidth: "92%",
            maxHeight: "74%",
          }}
          onOpenChange={({ open, reason }) => {
            if (open || p.busy) return;
            if (reason === "backdropPress" && p.outside) p.outside();
            else cancel();
          }}
        >
          <Command
            testID={p.id + "-search"}
            autoFocus
            query={query()}
            onQueryChange={(e) => query.set(e.query)}
            placeholder={search()}
            accessibilityLabel={search()}
            onCancel={cancel}
            items={p.items.map((item) => ({
              ...item,
              disabled: p.disabled || p.busy || item.disabled,
            }))}
            onSelect={({ id }) => {
              const item = byId().get(id);
              if (!item || item.disabled || p.disabled || p.busy) return;
              query.set("");
              p.select(id);
            }}
            class={commandClasses.root}
            style={{ maxHeight: "100%", flexShrink: 1 }}
            searchBarClass={commandClasses.searchBar}
            searchClass={commandClasses.search}
            listClass={`${commandClasses.list} max-h-96`}
            itemClass={commandClasses.item}
            searchPrefix={<Icon name="search" size={16} tint={colors.muted} />}
            empty={<CommandEmpty label={p.t("无匹配项", "No matches")} />}
            renderItem={(entry) => {
              const item = byId().get(entry.id);
              return (
                <CommandRow
                  entry={entry}
                  icon={item?.icon}
                  detail={item?.detail}
                  note={item?.note}
                />
              );
            }}
            footer={p.footer?.()}
          />
          <DialogNotice />
        </Dialog>
      </If>
    </>
  );
}
