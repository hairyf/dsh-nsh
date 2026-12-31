import { computed, platform, signal, type JSX } from "nsh";
import { Dialog } from "../../components/native/dialog";
import { Command, type CommandItem } from "nsh/base";
import { DialogNotice } from "./notice-toast";
import { modalEscape } from "../../components/native/modal-escape";
import {
  backdrop,
  colors,
  commandClasses,
  CommandEmpty,
  CommandRow,
  Icon,
  type IconName,
} from "../../components/gallery-ui";
import { pathKey } from "../features/sessions/workspace-tree";
import { sshLocation, workspaceLabel } from "../../shared/ssh-workspace";
import type { WorkspaceRecord } from "../../shared/domain-types";

export type DialogChoice = CommandItem & { detail?: string; note?: string; icon?: IconName };

type Props = {
  t: (zh: string, en: string) => string;
  id: string;
  search?: string;
  busy?: boolean;
  disabled?: boolean;
  close: () => void;
  outside?: () => void;
  items: DialogChoice[];
  select: (id: string) => void;
  footer?: () => JSX.Element;
};

export function workspaceName(name: string, defaultTitle: string) {
  return name === "default-workspace" ? defaultTitle : name;
}

export function workspaceChoices(workspaces: WorkspaceRecord[], current: string | null | undefined, defaultTitle: string) {
  const selected = current && pathKey(current);
  return workspaces.map((workspace) => {
    const location = sshLocation(workspace);
    const detail = location && location.host + " · " + location.root;
    return {
      id: workspace.id,
      label: location ? workspaceLabel(workspace) : workspaceName(workspace.name, defaultTitle),
      detail,
      keywords: [detail ?? workspace.path, workspace.name],
      checked: selected === pathKey(workspace.path),
    };
  });
}

function compareNames(a: DialogChoice, b: DialogChoice) {
  const han = /^[\u3400-\u9fff]/;
  return Number(han.test(b.label)) - Number(han.test(a.label)) ||
    a.label.toLowerCase().localeCompare(b.label.toLowerCase(), "zh-CN");
}

export function WorkspacePicker(p: Props & { mode: "workspace" | "folder" }) {
  const items = computed(() => [...p.items].sort((a, b) => {
    if (p.mode === "folder") {
      const priority = Number(b.id === "default") - Number(a.id === "default");
      if (priority) return priority;
    }
    return compareNames(a, b);
  }));
  return <ChoiceDialog {...p} items={items()} />;
}

export function ChoiceDialog(p: Props) {
  const query = signal("");
  const search = () => p.search ?? p.t("输入关键词筛选", "Filter choices");
  const byId = computed(() => new Map(p.items.map((item) => [item.id, item])));
  const cancel = () => {
    if (!p.busy) p.close();
  };
  modalEscape(() => true, cancel, true);
  return (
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
        autoFocus={platform.desktop}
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
  );
}
