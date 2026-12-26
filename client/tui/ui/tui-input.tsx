import { effect, platform, type InputRef, type PasteEvent, type StyleProp, type ViewRef, type ViewStyle } from "nsh";
import { Editor, type EditorRef, Input } from "nsh/base";
import { CELL_HEIGHT, CELL_WIDTH } from "../config";

export interface TuiInputRef {
  focus(): void;
  blur(): void;
  setSelection(start: number, end: number): void;
  reveal(options?: { vertical?: "nearest" | "start" | "center" | "end"; animated?: boolean }): void;
  readonly node: ViewRef;
}

export interface TuiInputProps {
  testID?: string;
  ref?: (ref: TuiInputRef) => void;
  value?: string;
  placeholder?: string;
  autoFocus?: boolean;
  readOnly?: boolean;
  masked?: boolean;
  caret?: boolean;
  selectTextOnFocus?: boolean;
  class?: string;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  autoComplete?: "off";
  autoCorrect?: boolean;
  autoCapitalize?: "none" | "sentences" | "words" | "characters";
  submitBehavior?: "submit" | "blurAndSubmit" | "newline";
  pasteBehavior?: "insert" | "report";
  pasteMaxSize?: number;
  onChange?: (e: { value: string }) => void;
  onSelectionChange?: (e: { start: number; end: number }) => void;
  onFocus?: () => void;
  onBlur?: () => void;
  onSubmit?: (e: { text: string }) => void;
  onCompositionChange?: (e: { composing: boolean }) => void;
  onPaste?: (e: PasteEvent) => void;
}

/**
 * Single-line terminal input that renders `<Editor>` in terminal mode (unless
 * `masked` is true) to avoid `<Input>`'s full-width purple focus accent band.
 */
export function TuiInput(props: TuiInputProps) {
  const useEditor = () => platform.idiom === "terminal" && !props.masked;
  let editorRef: EditorRef | undefined;
  let nativeText = props.value ?? "";
  let composing = false;

  effect(() => {
    if (!useEditor()) return;
    const next = props.value ?? "";
    if (!editorRef || next === nativeText) return;
    nativeText = next;
    editorRef.setValue(next);
  });

  return (
    <If
      when={useEditor()}
      else={
        <Input
          testID={props.testID}
          ref={(node: InputRef) => {
            props.ref?.({
              focus: () => node.focus(),
              blur: () => node.blur(),
              setSelection: (start, end) => node.setSelection(start, end),
              reveal: options => node.reveal(options),
              get node() { return node; },
            });
          }}
          value={props.value}
          placeholder={props.placeholder}
          autoFocus={props.autoFocus}
          readonly={props.readOnly}
          masked={props.masked}
          caret={props.caret}
          selectTextOnFocus={props.selectTextOnFocus}
          class={props.class}
          style={props.style}
          accessibilityLabel={props.accessibilityLabel}
          autoComplete={props.autoComplete}
          autoCorrect={props.autoCorrect}
          autoCapitalize={props.autoCapitalize}
          submitBehavior={props.submitBehavior}
          pasteBehavior={props.pasteBehavior}
          pasteMaxSize={props.pasteMaxSize}
          onChange={props.onChange}
          onSelectionChange={props.onSelectionChange}
          onFocus={props.onFocus}
          onBlur={props.onBlur}
          onSubmit={props.onSubmit}
          onCompositionChange={props.onCompositionChange}
          onPaste={props.onPaste}
        />
      }
    >
      <Editor
        testID={props.testID}
        ref={node => {
          editorRef = node;
          props.ref?.({
            focus: () => node.focus(),
            blur: () => node.blur(),
            setSelection: (start, end) =>
              node.setSelections([{ anchor: { line: 0, column: start }, head: { line: 0, column: end } }]),
            reveal: options => node.node.reveal(options),
            get node() { return node.node; },
          });
        }}
        autoFocus={props.autoFocus}
        defaultValue={props.value ?? ""}
        placeholder={props.placeholder}
        accessibilityLabel={props.accessibilityLabel}
        readOnly={props.readOnly}
        lineNumbers={false}
        activeLine={false}
        softWrap={false}
        folding={false}
        autoClose={false}
        autoIndent={false}
        highlighting={false}
        indentGuides={false}
        minRows={1}
        maxRows={1}
        cursorSurroundingLines={0}
        scrollBeyondLastLine={false}
        lineHeight={CELL_HEIGHT}
        class={props.class}
        style={[{ flex: 1, minWidth: CELL_WIDTH, height: CELL_HEIGHT }, props.style]}
        styles={props.caret === false ? { content: { padding: 0 }, caret: { opacity: 0 } } : { content: { padding: 0 } }}
        pasteBehavior={props.pasteBehavior}
        onPaste={props.onPaste}
        onFocus={() => {
          if (props.selectTextOnFocus) editorRef?.run("selectAll");
          props.onFocus?.();
        }}
        onBlur={() => props.onBlur?.()}
        onCompositionChange={e => {
          composing = e.composing;
          props.onCompositionChange?.(e);
        }}
        onSelectionChange={({ selections }) => {
          const primary = selections[selections.length - 1];
          if (!primary) return;
          props.onSelectionChange?.({
            start: Math.min(primary.anchor.column, primary.head.column),
            end: Math.max(primary.anchor.column, primary.head.column),
          });
        }}
        onChange={({ value }) => {
          const clean = value.replace(/[\r\n]+/g, "");
          if (clean !== value) {
            nativeText = clean;
            editorRef?.setValue(clean);
            const end = { line: 0, column: clean.length };
            editorRef?.setSelections([{ anchor: end, head: end }]);
            if (props.onSubmit && !composing) props.onSubmit({ text: clean });
            return;
          }
          nativeText = value;
          props.onChange?.({ value });
        }}
      />
    </If>
  );
}
