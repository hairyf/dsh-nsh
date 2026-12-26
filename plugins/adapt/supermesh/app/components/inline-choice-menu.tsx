/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/components/inline-choice-menu.tsx */
import { ViewStyle } from "nsh";
import { DropdownButton, Menu, MenuAction, menuPopup } from "./primitives";

export function InlineChoiceMenu<V extends string>(props: {
  label: string;
  placeholder?: string;
  value: V;
  options: readonly { id: V; label: string; disabled?: boolean }[];
  disabled: boolean;
  style?: ViewStyle;
  onChange: (next: V) => void;
}) {
  const currentLabel = () =>
    props.options.find(option => option.id === props.value)?.label
    ?? props.placeholder
    ?? props.options[0]?.label
    ?? "";
  return (
    <Menu margin={8} offset={4} {...menuPopup()} trigger={
      <DropdownButton
        size="small"
        variant="secondary"
        label={currentLabel()}
        disabled={props.disabled}
        accessibilityLabel={`${props.label}: ${currentLabel()}`}
        style={props.style}
      />
    }>
      <Each of={[...props.options]} key={o => o.id}>
        {opt => (
          <MenuAction
            label={opt().label}
            checked={props.value === opt().id}
            disabled={props.disabled || opt().disabled}
            onSelect={() => {
              if (!props.disabled && !opt().disabled) props.onChange(opt().id);
            }}
          />
        )}
      </Each>
    </Menu>
  );
}
