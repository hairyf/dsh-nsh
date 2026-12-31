import { SearchIcon } from "./icons";
import { platform, signal } from "nsh";
import { Command, type CommandItem } from "nsh/base";
import {
  colors,
  commandClasses,
  CommandEmpty,
  CommandRow,
} from "../../../../../client/components/gallery-ui";
import { useTranslation } from "../hooks/use-translation";

export function ChoiceCommand(p: {
  items: CommandItem[];
  placeholder: string;
  empty: string;
  noMatch?: string;
  match?: (item: CommandItem, query: string) => boolean;
  onCancel: () => void;
  onSelect: (id: string) => void;
}) {
  const { t } = useTranslation();
  const query = signal("");
  return (
    <Command
      style={{ flexShrink: 1 }}
      filterable={!p.match}
      items={p.match ? p.items.filter(item => p.match!(item, query())) : p.items}
      query={query()}
      onQueryChange={({ query: value }) => query.set(value)}
      onCancel={p.onCancel}
      autoFocus={platform.desktop}
      placeholder={p.placeholder}
      accessibilityLabel={p.placeholder}
      onSelect={({ id }) => p.onSelect(id)}
      searchBarClass={commandClasses.searchBar}
      searchClass={commandClasses.search}
      listClass={`${commandClasses.list} max-h-64`}
      itemClass={commandClasses.item}
      searchPrefix={<SearchIcon size={16} color={colors.muted} />}
      empty={
        <CommandEmpty
          label={p.items.length ? (p.noMatch ?? t("settingNoMatchingProjects")) : p.empty}
        />
      }
      renderItem={(entry) => <CommandRow entry={entry} />}
    />
  );
}
