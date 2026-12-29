import { keymap, signal, type KeyEvent } from "nsh";
import { SHORTCUT_SPECS } from "../../shared/keymap-config";

// App bindings run before a focused recorder's captureKeys handler.
export const shortcutRecording = signal("");

export const APP_SHORTCUTS = SHORTCUT_SPECS.filter(
  (spec) => spec.scope === "app" && spec.id !== "back" && spec.id !== "pasteAttachment",
).map((spec) => ({ ...spec, defaultKey: spec.defaultKey.replace(/^ctrl\+/, "mod+") }));

const apple = keymap.label("mod+a").includes("⌘");
const reserved = new Set(
  [
    ...(apple
      ? [
          "mod+h",
          "mod+alt+h",
          "mod+m",
          "mod+ctrl+f",
          "cmd+[",
          "ctrl+plus",
          "ctrl+shift+plus",
          "ctrl+minus",
          "ctrl+0",
        ]
      : ["alt+f4", "alt+left"]),
    "mod+q",
    "mod+plus",
    "mod+shift+plus",
    "mod+minus",
    "mod+0",
    "mod+a",
    "mod+c",
    "mod+v",
    "mod+x",
    "mod+z",
    "mod+shift+z",
    "mod+y",
  ].map((chord) => keymap.label(chord)),
);

export function shortcutAvailable(chord: string) {
  if (!/(^|\+)(mod|ctrl|cmd|alt)\+/.test(chord)) return false;
  try {
    return !reserved.has(keymap.label(chord));
  } catch {
    return false;
  }
}

export function appShortcuts(overrides: Readonly<Record<string, string>>) {
  const keys: Record<string, string> = {};
  for (const { id, defaultKey } of APP_SHORTCUTS) {
    const custom = overrides[id]?.trim().toLowerCase();
    keys[id] = custom && shortcutAvailable(custom) ? custom : defaultKey;
  }
  return keys;
}

const punctuation: Record<string, string> = {
  Comma: ",",
  Period: ".",
  Slash: "/",
  Backslash: "\\",
  BracketLeft: "[",
  BracketRight: "]",
  Minus: "-",
  Equal: "=",
  Backquote: "\u0060",
  Semicolon: ";",
  Quote: "'",
};

export function recordedShortcut(event: KeyEvent) {
  const { code, modifiers } = event;
  if (event.repeat || event.isComposing || modifiers.altGraph || (!apple && modifiers.platform))
    return;
  const parts = [];
  if (apple && modifiers.platform) parts.push("mod");
  if (modifiers.control) parts.push(apple ? "ctrl" : "mod");
  if (modifiers.alt) parts.push("alt");
  if (!parts.length) return;
  if (modifiers.shift) parts.push("shift");
  let key = event.key.toLowerCase().replace(/^arrow/, "");
  if (/^(Key[A-Z]|Digit[0-9])$/.test(code)) key = code.slice(-1).toLowerCase();
  else if (punctuation[code]) key = punctuation[code];
  else if (key === " ") key = "space";
  if (["control", "shift", "alt", "meta", "unidentified"].includes(key)) return;
  return [...parts, key].join("+");
}
