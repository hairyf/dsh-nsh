/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/pages/trigger/components/filters.tsx */
import { Text, View } from "nsh";
import {
  Button,
  Checkbox,
  checkboxLook,
  CheckboxMark,
  colors,
  DropdownButton,
  Input,
  inputLook,
  Menu,
  MenuAction,
  menuPopup,
} from "../../../components/primitives";
import { channelFilterItems } from "../../../config/channels";
import { useActions, useStore } from "../../../hooks/use-store";
import { useTranslation } from "../../../hooks/use-translation";
import { type Filters as FilterValues, KINDS, STATUSES } from "../model";

export function Filters() {
  const { t } = useTranslation();
  const filters = () => useStore(state => state.trigger.filters);
  const { setTriggerFilters, resetTriggerFilters } = useActions();

  const active = () => Boolean(
    filters().query.trim()
    || filters().channel !== "all"
    || filters().status !== "all"
    || filters().kind !== "all"
    || filters().mentionedOnly,
  );

  const menus = (): { key: "channel" | "kind" | "status"; label: string; items: { id: string; label: string }[] }[] => [
    { key: "channel", label: t("triggerChannelFilter"), items: channelFilterItems(t) },
    {
      key: "kind",
      label: t("triggerKindFilter"),
      items: [
        { id: "all", label: t("triggerAllKinds") },
        ...Object.entries(KINDS).map(([id, label]) => ({ id, label: t(label) })),
      ],
    },
    {
      key: "status",
      label: t("triggerStatusFilter"),
      items: [
        { id: "all", label: t("triggerAllStatuses") },
        ...Object.entries(STATUSES).map(([id, status]) => ({ id, label: t(status.label) })),
      ],
    },
  ];

  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
      <Input
        {...inputLook({ style: { flex: 1, minWidth: 180, flexShrink: 1, fontSize: 12 } })}
        value={filters().query}
        onChange={({ value }) => setTriggerFilters({ query: value })}
        placeholder={t("triggerSearch")}
        accessibilityLabel={t("triggerSearch")}
      />
      <If when={active()}>
        <Button size="small" variant="ghost" label={t("triggerReset")} onPress={resetTriggerFilters} />
      </If>
      <Each of={menus()} key={m => m.key}>
        {menu => {
          const currentLabel = () =>
            menu().items.find(item => item.id === filters()[menu().key])?.label ?? menu().items[0]?.label ?? "";
          return (
            <Menu
              margin={8}
              offset={4}
              {...menuPopup()}
              trigger={
                <DropdownButton
                  size="small"
                  variant="secondary"
                  label={currentLabel()}
                  accessibilityLabel={`${menu().label}: ${currentLabel()}`}
                />
              }
            >
              <Each of={menu().items} key={item => item.id}>
                {item => (
                  <MenuAction
                    label={item().label}
                    checked={filters()[menu().key] === item().id}
                    onSelect={() => setTriggerFilters({ [menu().key]: item().id } as Partial<FilterValues>)}
                  />
                )}
              </Each>
            </Menu>
          );
        }}
      </Each>
      <Checkbox
        class="group flex-row items-center gap-2"
        {...checkboxLook()}
        checked={filters().mentionedOnly}
        indicator={<CheckboxMark mark={filters().mentionedOnly ? "check" : null} />}
        onChange={() => setTriggerFilters({ mentionedOnly: !filters().mentionedOnly })}
        style={{ height: 32, flexShrink: 0, paddingHorizontal: 4 }}
      >
        <Text style={{ fontSize: 12, color: colors.text, numberOfLines: 1 }}>{t("triggerMentionedOnly")}</Text>
      </Checkbox>
    </View>
  );
}
