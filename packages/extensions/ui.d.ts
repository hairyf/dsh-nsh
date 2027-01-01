import type { JSX } from "nsh";

export type Tone = "neutral" | "accent" | "info" | "warn" | "danger" | "up" | "down";
export interface HostUI {
  Note(props: { text: string; error?: boolean }): JSX.Element;
  Actions(props: { children: JSX.Element; end?: boolean }): JSX.Element;
  Field(props: {
    label?: string;
    hint?: string;
    value: string;
    change(value: string): void;
    secret?: boolean;
    multiline?: boolean;
    testID?: string;
  }): JSX.Element;
  Choice(props: {
    label: string;
    items: { value: string; title: string; disabled?: boolean }[];
    value: string;
    change(value: string): void;
    disabled?: boolean;
    settings?: boolean;
  }): JSX.Element;
  Badge(props: { label: string; tone?: Tone; outline?: boolean }): JSX.Element;
  Button(props: {
    testID?: string;
    label: string;
    accessibilityLabel?: string;
    variant?: "primary" | "secondary" | "accent" | "ghost" | "danger";
    size?: "small" | "regular" | "large";
    disabled?: boolean;
    busy?: boolean;
    selected?: boolean;
    onPress(): void;
  }): JSX.Element;
  Card(props: {
    title?: string;
    subtitle?: JSX.Element;
    right?: JSX.Element;
    flush?: boolean;
    children: JSX.Element;
  }): JSX.Element;
  Caption(props: { label: JSX.Element; note?: JSX.Element }): JSX.Element;
  Row(props: {
    first?: boolean;
    focusable?: boolean;
    onPress?: () => void;
    children: JSX.Element;
  }): JSX.Element;
  Section(props: { title: string; note?: string; children: JSX.Element }): JSX.Element;
  Spinner(props: { size: number; tint: string }): JSX.Element;
  Status(props: { label: string; tone?: Tone }): JSX.Element;
  Toggle(props: { value: boolean; onChange(value: boolean): void; label?: string }): JSX.Element;
  Meter(props: { value: number; tone?: Tone; marker?: number }): JSX.Element;
  Sheet(props: { open: boolean; onClose(): void; children: JSX.Element }): JSX.Element;
}
