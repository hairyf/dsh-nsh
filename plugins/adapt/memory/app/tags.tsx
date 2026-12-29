import { computed, platform, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import {
  colors,
  finish,
  focusRing,
  Icon,
  inputLook,
} from "../../../../client/components/gallery-ui";
import type { Translate } from "../controller";

const row = {
  flexDirection: "row",
  alignItems: "center",
  gap: 6,
  flexWrap: "wrap",
  maxWidth: "100%",
} as const;
// NSH Gallery / Controls / Chip. Keep the hit area independent of text length.
const height = platform.desktop ? 26 : 32;
function chip() {
  return {
    flexDirection: "row",
    alignItems: "center",
    maxWidth: "100%",
    gap: 6,
    height,
    paddingLeft: 9,
    paddingRight: 9,
    borderRadius: height / 2,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.raised,
    boxShadow: finish.chip.boxShadow,
  } as const;
}
function label() {
  return {
    fontSize: platform.desktop ? 12 : 14,
    color: colors.text,
    numberOfLines: 1,
    flexShrink: 1,
    minWidth: 0,
  } as const;
}
const feedback = {
  class: "items-center justify-center rounded-full enabled:hover:bg-foreground/8 active:bg-track",
  get focusVisibleStyle() {
    return focusRing();
  },
};

export function MemoryTags(p: { tags: string[] }) {
  return (
    <If when={p.tags.length}>
      <View style={row}>
        <Each of={p.tags}>
          {(tag) => (
            <View style={chip()}>
              <Text style={label()}>{tag()}</Text>
            </View>
          )}
        </Each>
      </View>
    </If>
  );
}

const split = (value: string) =>
  value
    .split(/[,，、;；\r\n\t]/)
    .map((tag) => tag.trim())
    .filter(Boolean);
export function tagDraft(initial: string[]) {
  const tags = signal(initial);
  const draft = signal("");
  const editing = signal(false);
  // Saving from the keyboard also includes uncommitted text, even without blur.
  const values = computed(() => [...new Set([...tags(), ...split(draft())])]);
  function commit() {
    if (!editing()) return;
    tags.set(values());
    draft.set("");
    editing.set(false);
  }
  return { tags, draft, editing, values, commit };
}

export function TagField(p: { state: ReturnType<typeof tagDraft>; t: Translate }) {
  const { tags, draft, editing, commit } = p.state;
  // Keep the localized chip's footprint when its inline editor takes focus.
  let addWidth: number | undefined;
  let selection = { start: 0, end: 0 };
  const add = () => p.t("添加标签", "Add tag");
  const size = height - (platform.desktop ? 8 : 4);
  return (
    <View style={row}>
      <Each of={tags()}>
        {(tag, index) => (
          <View style={{ ...chip(), paddingRight: 3 }}>
            <Text style={label()}>{tag()}</Text>
            <Button
              {...feedback}
              style={{ width: size, height: size }}
              testID={"memory-tag-remove-" + index()}
              accessibilityLabel={p.t("删除标签 ", "Remove tag ") + tag()}
              onPress={() => tags.update((list) => list.filter((_, i) => i !== index()))}
            >
              <Icon name="close" size={platform.desktop ? 10 : 12} tint={colors.muted} />
            </Button>
          </View>
        )}
      </Each>
      <If
        when={editing()}
        else={
          <Button
            {...feedback}
            style={chip()}
            testID="memory-tag-add"
            accessibilityLabel={add()}
            onLayout={({ bounds }) => {
              addWidth = bounds.size.width;
            }}
            onPress={() => editing.set(true)}
          >
            <Icon name="plus" size={platform.desktop ? 12 : 14} tint={colors.muted} />
            <Text style={label()}>{add()}</Text>
          </Button>
        }
      >
        <Input
          {...inputLook({
            style: { width: addWidth, maxWidth: "100%", height, fontSize: label().fontSize },
          })}
          testID="memory-tags"
          accessibilityLabel={add()}
          placeholder={add()}
          autoFocus
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="done"
          value={draft()}
          onChange={({ value }) => draft.set(value)}
          onSelectionChange={({ start, end }) => {
            selection = { start, end };
          }}
          pasteBehavior="report"
          onPaste={({ text }) => {
            if (!text) return;
            const current = draft();
            const pasted = text.replace(/[\n\r\t]+/g, ",");
            draft.set(current.slice(0, selection.start) + pasted + current.slice(selection.end));
            if (split(pasted).length > 1) commit();
          }}
          onSubmit={commit}
          onBlur={commit}
        />
      </If>
    </View>
  );
}
