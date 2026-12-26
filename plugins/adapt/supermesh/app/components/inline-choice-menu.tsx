import { signal, Text, type ViewStyle } from "nsh";
import { Button, colors, DropdownButton, Menu, MenuAction, menuPopup, Modal } from "./primitives";
import { ChoiceCommand } from "./choice-command";
import { useTranslation } from "../hooks/use-translation";

export function InlineChoiceMenu<V extends string>(props: {
  label: string;
  placeholder?: string;
  value: V;
  options: readonly { id: V; label: string; disabled?: boolean }[];
  disabled: boolean;
  loading?: boolean;
  error?: string | null;
  onReload?: () => void;
  empty?: string;
  style?: ViewStyle;
  onChange: (next: V) => void;
}) {
  const { t } = useTranslation();
  const open = signal(false);
  const close = () => open.set(false);
  const currentLabel = () =>
    props.options.find((option) => option.id === props.value)?.label ??
    props.placeholder ??
    props.label;
  function select(id: string) {
    const option = props.options.find((item) => item.id === id);
    if (props.disabled || props.loading || props.error || !option || option.disabled) return;
    close();
    props.onChange(option.id);
  }
  // Synchronous enum fields use the upstream dense anchored menu, not a second dialog.
  if (!props.onReload) {
    return (
      <Menu
        placement="bottom"
        align="start"
        margin={8}
        offset={4}
        {...menuPopup()}
        open={open() && !props.disabled}
        onOpenChange={({ open: next }) => open.set(next && !props.disabled)}
        trigger={
          <DropdownButton
            size="small"
            variant="secondary"
            disabled={props.disabled}
            style={{ height: 32, minWidth: 0, justifyContent: "space-between", ...props.style }}
            label={currentLabel()}
            accessibilityLabel={`${props.label}: ${currentLabel()}`}
          />
        }
      >
        <Each of={[...props.options]} key={(item) => item.id}>
          {(item) => (
            <MenuAction
              label={item().label}
              checked={item().id === props.value}
              disabled={props.disabled || item().disabled}
              onSelect={() => select(item().id)}
            />
          )}
        </Each>
      </Menu>
    );
  }
  return (
    <>
      <DropdownButton
        size="small"
        variant="secondary"
        label={currentLabel()}
        disabled={props.disabled}
        accessibilityLabel={`${props.label}: ${currentLabel()}`}
        style={props.style}
        onPress={() => open.set(true)}
      />
      <If when={open()}>
        <Modal
          open
          onClose={close}
          title={props.label}
          footer={
            <>
              <If when={!!props.onReload}>
                <Button
                  size="small"
                  variant="ghost"
                  disabled={props.loading}
                  label={t(props.error ? "modelRetry" : "commonRefresh")}
                  onPress={() => props.onReload?.()}
                />
              </If>
              <Button size="small" variant="ghost" label={t("commonCancel")} onPress={close} />
            </>
          }
        >
          <ChoiceCommand
            placeholder={props.label}
            onCancel={close}
            onSelect={select}
            items={
              props.loading || props.error
                ? []
                : props.options.map((option) => ({ ...option, checked: option.id === props.value }))
            }
            empty={
              props.loading ? t("commonLoading") : props.error || t("settingNoMatchingProjects")
            }
          />
          <If when={!props.loading && !props.error && !!props.empty && !!props.options.length}>
            <Text style={{ color: colors.muted }}>{props.empty}</Text>
          </If>
        </Modal>
      </If>
    </>
  );
}
