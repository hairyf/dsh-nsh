import { computed, View } from "nsh";
import { Markdown as GalleryMarkdown } from "../../../components/longbridge/gallery-markdown";
import { blocks, Markdown } from "../../../components/longbridge/markdown";
import { splitWorkspaceImages } from "../../../components/longbridge/markdown-images";
import { c, isDark } from "../../../components/longbridge/ui";
import { markdownForDisplay, MarkdownView } from "../../../components/markdown-link";
import type { DshStore } from "../../../shared/app-store";
import { streamInk } from "./stream-ink";
import { fileOpener } from "../../../components/file-opener";

// Each entry becomes immutable when the following paragraph starts. Keep one
// live entry so closing a paragraph never moves it to a different component.
type Section = { start: number; text?: string };
export function markdownSections() {
  let previous = "",
    lineStart = 0,
    boundary = 0;
  let fence = "",
    math = false,
    widget = false;
  let sections: Section[] = [{ start: 0 }];
  return (text: string) => {
    if (!text.startsWith(previous)) {
      lineStart = boundary = 0;
      math = widget = false;
      fence = "";
      sections = [{ start: 0 }];
    }
    previous = text;
    // Scan completed lines only. Anything inside a fence, display equation
    // or multi-line widget must stay together, including its blank lines.
    for (let end = text.indexOf("\n", lineStart); end >= 0; end = text.indexOf("\n", lineStart)) {
      const line = text.slice(lineStart, end).replace(/\r$/, "");
      lineStart = end + 1;
      if (fence) {
        if (line.trimStart().startsWith(fence) && /^ {0,3}(?:`+|~+)\s*$/.test(line)) fence = "";
      } else if (widget || /<x-widget\b/.test(line)) {
        widget = !/<\/x-widget>|\/>/.test(line);
      } else if ((line.match(/\$\$/g)?.length ?? 0) % 2) math = !math;
      else if (!math) {
        fence = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1] ?? "";
        if (!line.trim()) boundary = lineStart;
      }
    }
    const last = sections[sections.length - 1];
    if (boundary > last.start && /\S/.test(text.slice(boundary))) {
      const prefix = text.slice(last.start, boundary);
      if (prefix.trim())
        sections = [
          ...sections.slice(0, -1),
          { start: last.start, text: prefix },
          { start: boundary },
        ];
    }
    return sections;
  };
}

type Props = {
  text: string;
  streaming: boolean;
  secondary?: boolean;
  store: DshStore;
  animate?: boolean;
};

// Use the same native inline view and typography as Longbridge without its
// per-block Enter animation. Leave all structural and rich blocks to it.
function SectionView(p: Props) {
  const paragraph = computed(() => {
    const settings = p.store.settings();
    const source = markdownForDisplay(
      p.text,
      p.streaming,
      settings.lang === "zh-CN" ? "链接不完整" : "Incomplete link",
    );
    const parsed = blocks(source, p.streaming);
    if (parsed[0]?.kind !== "paragraph") return;
    const [block, extra] = splitWorkspaceImages(parsed[0]);
    if (extra || block.kind !== "paragraph") return;
    if (parsed.length === 1) return { body: block.text };
    // An unblanked list/heading can start immediately after prose. Keep
    // the prose mounted and give only the new structures to Longbridge.
    const end = source.indexOf("\n", block.text.length);
    if (end < 0) return;
    const prefix = blocks(source.slice(0, end), p.streaming);
    if (prefix.length === 1 && prefix[0].text === block.text)
      return { body: block.text, rest: source.slice(end + 1) };
  });
  const body = computed(() => paragraph()?.body);
  const colors = streamInk(
    () => !!p.animate && p.streaming,
    () => (p.secondary ? c.muted : c.text),
  );
  const math = () => p.store.settings().mathRendering !== "source";
  const rich = () =>
    /!\[[^\]]*\]\(/.test(body() ?? "") || (math() && /\$[^$]+\$/.test(body() ?? ""));
  const size = () => p.store.settings().chatTextSize;
  return (
    <If
      when={body() !== undefined}
      else={
        <Markdown store={p.store} text={p.text} secondary={p.secondary} streaming={p.streaming} />
      }
    >
      <If
        when={rich()}
        else={
          <MarkdownView
            files={fileOpener(p.store)}
            selectable
            markdown={body()}
            textColors={colors()}
            options={{
              math: false,
              html: false,
              images: false,
              preserveLineBreaks: true,
              streaming: p.streaming,
            }}
            styles={{
              root: {
                color: p.secondary ? c.muted : c.text,
                fontSize: p.secondary
                  ? 14
                  : size() === "compact"
                    ? 14
                    : size() === "large"
                      ? 18
                      : 15,
                lineHeight: p.secondary ? 21 : 28,
                fontWeight: "400",
                letterSpacing: 0.1,
              },
              code: {
                fontFamily: "monospace",
                color: isDark() ? "#d8c8ef" : "#704a91",
                fontSize: 13.5,
                backgroundColor: c.elevated,
              },
              link: { color: c.blue, textDecorationLine: "underline" },
            }}
          />
        }
      >
        <GalleryMarkdown files={fileOpener(p.store)} md={body()!} id="paragraph" math={math()} streaming={p.streaming} />
      </If>
      <If when={paragraph()?.rest}>
        <Markdown
          store={p.store}
          text={paragraph()!.rest!}
          secondary={p.secondary}
          streaming={p.streaming}
        />
      </If>
    </If>
  );
}

export function ChatMarkdown(p: Props) {
  // Settled history keeps the original one-shot rendering and memory cost.
  if (!p.streaming)
    return (
      <Markdown store={p.store} text={p.text} secondary={p.secondary} streaming={p.streaming} />
    );
  const partition = markdownSections();
  const sections = computed(() => partition(p.text));
  return (
    <View style={{ gap: p.secondary ? 8 : 17 }}>
      <Each of={sections()} key="index">
        {(section) => (
          <SectionView
            store={p.store}
            secondary={p.secondary}
            animate={p.animate}
            text={section().text ?? p.text.slice(section().start)}
            streaming={section().text === undefined && p.streaming}
          />
        )}
      </Each>
    </View>
  );
}
