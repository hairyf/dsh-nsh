import { agentSections, type AgentSection } from "../../supermesh/memory";
import { MemoryTags, tagDraft, TagField } from "./tags";
import { ScopePicker } from "./scope-picker";
import { computed, platform, signal, Text, View, type JSX } from "nsh";
import {
  Badge,
  controlSize,
  DisclosureChevron,
  disclosurePanel,
  disclosureTriggerLook,
  RowLabel,
  datePickerLook,
  DateTrigger,
  inputLook,
  Segmented,
  toastText,
  Button,
  dialogText,
  toastTitle,
} from "../../../../client/components/gallery-ui";
import { Collapsible, DatePicker, Input } from "nsh/base";
import { Choice } from "../../../../client/app/features/providers/controls";
import { Actions, Entry, Field, Note } from "../../../../client/app/pages/layout";
import { LibraryDialog } from "../../../../client/app/pages/library-layout";
import {
  categories,
  identityTypes,
  identityLabels,
  type Identity,
  labels,
  scopeLabel,
  statuses,
  type Category,
  type Controller,
  type Memory,
  type Source,
  type Translate,
  type Status,
} from "../controller";

export function day(time: number) {
  const date = new Date(time);
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}
function parseDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN;
  const date = new Date(value + "T00:00:00");
  return day(date.getTime()) === value ? date.getTime() : NaN;
}
export { ScopePicker };
export function Failure(p: { c: Controller; retry?: boolean }) {
  return (
    <If when={!!p.c.error()}>
      <Actions>
        <Note error text={p.c.error()} />
        <If when={p.retry}>
          <Button
            variant="secondary"
            label={p.c.t("重试", "Retry")}
            onPress={() => void p.c.run("scopes")}
          />
        </If>
      </Actions>
    </If>
  );
}
export function DataDialog(p: {
  c: Controller;
  clear: boolean;
  picker?: boolean;
  openSession?: (id: string) => void;
  close: () => void;
}) {
  const { c } = p;
  const { t, job, busy } = c;
  function daysAgo(days: number) {
    const d = new Date();
    d.setDate(d.getDate() - days);
    return day(d.getTime());
  }
  const from = signal(daysAgo(29));
  const calendar = signal(false);
  const to = signal(day(Date.now()));
  const end = () => {
    const date = new Date(parseDay(to()));
    date.setDate(date.getDate() + 1);
    return date.getTime() - 1;
  };
  const valid = () => parseDay(from()) >= 0 && parseDay(from()) <= end();
  const running = () => job()?.state === "running" && !!job()?.session;
  const title = () =>
    p.clear ? t("清空记忆", "Clear memories") : t("分析历史会话", "Analyze past chats");
  const submit = async () => {
    if (busy()) return;
    if (p.clear) {
      if (await c.run("clear", { confirm: c.scope(), revision: c.data()?.revision })) p.close();
    } else {
      const session = running() ? job()?.session : await c.analyze(parseDay(from()), end());
      if (session) {
        p.close();
        p.openSession?.(session);
      }
    }
  };
  return (
    <LibraryDialog
      title={title()}
      id="memory-data"
      busy={busy()}
      close={p.close}
      footer={
        <Actions end>
          <Button
            label={t("取消", "Cancel")}
            disabled={busy()}
            variant="secondary"
            onPress={p.close}
          />
          <Button
            testID="memory-data-confirm"
            variant={p.clear ? "danger" : "primary"}
            disabled={
              busy() ||
              !c.data() ||
              c.selected()?.readOnly ||
              (p.clear ? !c.rows().length : !running() && !valid())
            }
            label={
              p.clear
                ? title()
                : running()
                  ? t("查看分析会话", "Open analysis chat")
                  : t("开始分析", "Start analysis")
            }
            onPress={submit}
          />
        </Actions>
      }
    >
      <If when={p.picker} else={<Note text={c.selected() ? scopeLabel(c.selected()!, t) : ""} />}>
        <ScopePicker c={c} />
      </If>
      <If
        when={p.clear}
        else={
          <>
            <If when={!running()}>
              <View style={{ gap: 6 }}>
                <Note text={t("会话日期", "Conversation dates")} />
                <DatePicker
                  range
                  {...datePickerLook()}
                  testID="memory-range"
                  accessibilityLabel={t("会话日期", "Conversation dates")}
                  value={[from(), to()]}
                  onOpenChange={({ open }) => calendar.set(open)}
                  onChange={({ value }) => {
                    if (Array.isArray(value) && value[0] && value[1]) {
                      from.set(value[0]);
                      to.set(value[1]);
                    }
                  }}
                  presets={[7, 30, 90].map((days) => ({
                    label: t("最近 " + days + " 天", "Last " + days + " days"),
                    value: [daysAgo(days - 1), daysAgo(0)] as [string, string],
                  }))}
                  trigger={<DateTrigger title={from() + "  –  " + to()} open={calendar()} />}
                />
              </View>
            </If>
            <Text style={dialogText()}>
              {running()
                ? t(
                    "分析正在进行，可在会话中查看进度。",
                    "Open the running analysis to see progress.",
                  )
                : t(
                    "仅分析尚未处理的对话。确认后将打开默认工作区的「分析会话」。",
                    "Only unprocessed conversations will be analyzed. Open the analysis chat in the default workspace to follow progress.",
                  )}
            </Text>
          </>
        }
      >
        <Text style={dialogText()}>
          {t(
            "将永久删除此范围的 " + c.rows().length + " 条记忆及其修订记录，无法撤销。",
            "Permanently delete " +
              c.rows().length +
              " memories and their revision history in this scope. This cannot be undone.",
          )}
        </Text>
      </If>
      <Failure c={c} retry />
    </LibraryDialog>
  );
}

// Only supporting evidence and related records use disclosure.
function More(p: { title: string; children: JSX.Element }) {
  const open = signal(false);
  return (
    <Collapsible
      reveal
      open={open()}
      content={
        <View style={{ ...disclosurePanel({ gap: 10, start: 8 }), paddingTop: 6 }}>
          {p.children}
        </View>
      }
    >
      <View
        role="button"
        accessibilityState={{ expanded: open() }}
        onPress={() => open.set(!open())}
        {...disclosureTriggerLook({
          first: true,
          style: { marginHorizontal: 0, minHeight: controlSize.line },
        })}
      >
        <RowLabel label={p.title} />
        <DisclosureChevron open={open()} />
      </View>
    </Collapsible>
  );
}
function Preview(p: { text: string; t: Translate }) {
  const clipped = signal(false);
  const expanded = signal(false);
  return (
    <View style={{ gap: 4 }}>
      <Text
        style={{ ...dialogText(), numberOfLines: expanded() ? undefined : 3 }}
        onTextLayout={({ lines }) => {
          if (!expanded())
            clipped.set(
              lines.length > 3 ||
                (lines.length === 3 &&
                  lines
                    .map((l) => l.text)
                    .join("")
                    .replace(/\s/g, "").length < p.text.replace(/\s/g, "").length),
            );
        }}
      >
        {p.text}
      </Text>
      <If when={clipped() || p.text.length > 140 || p.text.split("\n").length > 3}>
        <Actions>
          <Button
            size="small"
            variant="ghost"
            label={expanded() ? p.t("收起", "Collapse") : p.t("展开全文", "Read more")}
            onPress={() => expanded.set(!expanded())}
          />
        </Actions>
      </If>
    </View>
  );
}

export function Editor(p: {
  saved?: (kind: Category, section: AgentSection) => void;
  openSession?: (session: string) => void;
  startChat?: (prompt?: string) => void;
  c: Controller;
  kind: Category;
  section?: AgentSection;
  item?: Memory;
  close: () => void;
}) {
  const { c, item } = p;
  const { t } = c;
  const names = () => labels(t);
  const kind = signal<Category>(item?.kind ?? p.kind);
  const section = signal<AgentSection>(item?.section ?? p.section ?? "facts");
  const limit = () => c.data()?.quota?.maxEntryChars ?? (native() ? 300 : 4000);
  const identity = signal<Identity>(item?.identityType ?? "personal");
  const status = signal<Status>(item?.status ?? "active");
  const title = signal(item?.title ?? "");
  const text = signal(item?.text ?? "");
  const tags = tagDraft(item?.tags ?? []);
  const tagsList = tags.values;
  const nextSteps = signal(item?.nextSteps ?? "");
  const openQuestions = signal(item?.openQuestions ?? "");
  const date = signal(day(item?.date ?? Date.now()));
  const native = () => kind() !== "rule" && ["bot", "room"].includes(c.selected()?.kind ?? "");
  const writable = () => !c.selected()?.readOnly;
  const mode = signal<"edit" | "delete" | "restore">("edit");
  const history = signal(false);
  const selectedVersion = signal<number | undefined>(undefined);
  const prior = computed(() => item?.revisions.find((row) => row.version === selectedVersion()));
  const pending = () => item?.state === "pending";
  const edited = () =>
    text() !== item?.text ||
    title() !== item?.title ||
    JSON.stringify(tagsList()) !== JSON.stringify(item?.tags);
  const height = signal(0);
  const calendar = signal(false);
  const apply = async (action: string, value?: string) => {
    if (!item || !writable() || c.busy()) return;
    if (
      await c.run(action, {
        id: item.id,
        version: item.version,
        previous: c.mesh() ? item : undefined,
        target: selectedVersion(),
        value,
      })
    )
      p.close();
  };
  const save = async () => {
    if (c.busy() || !writable() || !valid()) return;
    const destination = section();
    const entry = {
      section: c.mesh() ? section() : undefined,
      kind: kind(),
      identityType: kind() === "identity" ? identity() : undefined,
      status: status(),
      title: title(),
      text: text(),
      tags: tagsList(),
      nextSteps: nextSteps(),
      openQuestions: openQuestions(),
      date: kind() === "activity" ? parseDay(date()) : (item?.date ?? Date.now()),
    };
    if (
      await c.run("save", {
        entry,
        previous: c.mesh() ? item : undefined,
        id: item?.id,
        version: item?.version,
      })
    ) {
      p.close();
      p.saved?.(entry.kind, destination);
    }
  };

  const heading = () =>
    mode() === "delete"
      ? t("删除这条记忆？", "Delete this memory?")
      : mode() === "restore"
        ? t("恢复此版本？", "Restore this version?")
        : history()
          ? t("修订历史", "Revision history")
          : !item
            ? t("添加记忆", "Add memory")
            : writable()
              ? t("编辑记忆", "Edit memory")
              : t("查看记忆", "View memory");
  const hint = () =>
    c.mesh()
      ? t("主代理需要记住什么？", "What should this agent remember?")
      : {
          identity: t("你的职业、角色或背景", "Your role, occupation or background"),
          preference: t(
            "你希望助手记住什么偏好？",
            "What should the assistant remember about your preferences?",
          ),
          context: t("这个项目目前进展如何？", "Where does the project stand?"),
          activity: t("发生了什么？", "What happened?"),
          rule: t("下次遇到类似任务时，应该怎么做？", "How should similar tasks be handled?"),
        }[kind()];
  const validTags = () => tagsList().length <= 12 && tagsList().every((tag) => tag.length <= 40);
  const valid = () => !!text().trim() && text().length <= limit() && validTags();
  const cancel = () => {
    if (mode() !== "edit") mode.set("edit");
    else if (history()) history.set(false);
    else p.close();
  };
  function Sources(props: { title: string; items: Source[] }) {
    return (
      <If when={props.items.length}>
        <More title={props.title + " · " + props.items.length}>
          <Each of={props.items}>
            {(source) => {
              const label = () =>
                [
                  day(source().time),
                  source().correction ? t("用户纠正", "Correction") : "",
                  source().session,
                ]
                  .filter(Boolean)
                  .join(" · ");
              return (
                <If
                  when={!!p.openSession && !["room", "bot"].includes(c.selected()?.kind ?? "")}
                  else={
                    <View style={{ gap: 4 }}>
                      <Note text={label()} />
                      <Preview text={source().text} t={t} />
                    </View>
                  }
                >
                  <Entry
                    icon="chat"
                    title={label()}
                    detail={source().text}
                    onPress={() => p.openSession?.(source().session)}
                  />
                </If>
              );
            }}
          </Each>
        </More>
      </If>
    );
  }
  const pair = { flexDirection: "row", alignItems: "center", gap: 12, flexWrap: "wrap" } as const;
  const column = { flexGrow: 1, flexBasis: platform.desktop ? 180 : 142, minWidth: 0 };
  function Classification() {
    if (c.mesh())
      return (
        <Choice
          label={t("分类", "Category")}
          items={agentSections.map((id) => ({ value: id, title: names()[id] }))}
          value={section()}
          change={(value) => section.set(value as AgentSection)}
        />
      );
    if (item?.kind === "rule")
      return (
        <Actions>
          <Badge label={names().rule} />
        </Actions>
      );
    const kinds = categories.filter((id) => !item || id !== "rule");
    return (
      <View style={pair}>
        <View style={column}>
          <Choice
            label={t("分类", "Category")}
            items={kinds.map((id) => ({ value: id, title: names()[id] }))}
            value={kind()}
            change={(value) => kind.set(value as Category)}
          />
        </View>
        <If when={kind() === "context"}>
          <View style={column}>
            <Choice
              label={t("状态", "Status")}
              items={statuses.map((id) => ({ value: id, title: names()[id] }))}
              value={status()}
              change={(value) => status.set(value as Status)}
            />
          </View>
        </If>
        <If when={kind() === "identity"}>
          <View style={column}>
            <Segmented
              size="field"
              fill
              options={identityTypes.map((id) => ({ value: id, label: identityLabels(t)[id] }))}
              value={identity()}
              onChange={identity.set}
            />
          </View>
        </If>
        <If when={kind() === "activity"}>
          <View style={column}>
            <DatePicker
              {...datePickerLook()}
              value={date()}
              onChange={({ value }) => {
                if (typeof value === "string") date.set(value);
              }}
              onOpenChange={({ open }) => calendar.set(open)}
              accessibilityLabel={t("日期", "Date")}
              trigger={<DateTrigger title={date()} open={calendar()} />}
            />
          </View>
        </If>
      </View>
    );
  }
  function Fields() {
    if (!writable())
      return (
        <>
          <If when={!!item?.title}>
            <Text style={toastTitle()}>{item?.title}</Text>
          </If>
          <If
            when={kind() === "context" && !c.mesh()}
            else={
              <>
                <MemoryTags tags={tagsList()} />
                <Preview text={text()} t={t} />
              </>
            }
          >
            <ContextDossier c={c} item={item!} />
          </If>
        </>
      );
    return (
      <>
        <Classification />
        <If when={!c.mesh()}>
          <Field
            label={t("标题", "Title")}
            hint={t("简短概括", "Short title")}
            value={title()}
            change={title.set}
            testID="memory-title"
          />
          <TagField state={tags} t={t} />
          <If when={!validTags()}>
            <Note
              error
              text={t("最多 12 个标签，每个最多 40 字。", "Up to 12 tags of 40 characters each.")}
            />
          </If>
        </If>
        <View style={{ gap: 6 }}>
          <Note
            text={
              kind() === "context" && !c.mesh()
                ? t("当前进展", "Current progress")
                : t("内容", "Content")
            }
          />
          <Input
            {...inputLook({
              multiline: !native(),
              invalid: () => text().length > limit(),
              style: () => ({
                height: native() ? undefined : Math.max(74, Math.min(136, height() + 26)),
              }),
            })}
            testID="memory-text"
            scrollbar={false}
            accessibilityLabel={t("记忆内容", "Memory content")}
            value={text()}
            placeholder={hint()}
            multiline={!native()}
            autoFocus={!item}
            onContentSizeChange={(e) => height.set(e.size.height)}
            onChange={({ value }) => text.set(value)}
          />
          <If when={native() || c.mesh() || text().length > limit() * 0.9}>
            <Note error={text().length > limit()} text={text().length + " / " + limit()} />
          </If>
        </View>

        <If when={!c.mesh() && kind() === "context"}>
          <View style={pair}>
            <View style={column}>
              <Field
                label={t("下一步", "Next steps")}
                hint={t("接下来做什么？", "What comes next?")}
                value={nextSteps()}
                change={nextSteps.set}
                testID="memory-next"
              />
            </View>
            <View style={column}>
              <Field
                label={t("待解决问题", "Open questions")}
                hint={t("还有哪些阻碍？", "What is blocking progress?")}
                value={openQuestions()}
                change={openQuestions.set}
                testID="memory-questions"
              />
            </View>
          </View>
        </If>
      </>
    );
  }
  function Details() {
    if (!item) return null;
    const enabled = item.state === "enabled";
    const blocked = () => c.busy() || edited();
    return (
      <>
        <If when={item.kind === "rule" && writable()}>
          <Actions>
            <If
              when={pending()}
              else={
                <>
                  <Button
                    variant="secondary"
                    size="small"
                    disabled={blocked()}
                    label={enabled ? t("停用", "Disable") : t("启用", "Enable")}
                    onPress={() => void apply("state", enabled ? "disabled" : "enabled")}
                  />
                  <If when={!!p.startChat}>
                    <Button
                      variant="secondary"
                      size="small"
                      icon="spark"
                      disabled={blocked()}
                      label={t("转为技能草稿", "Draft skill")}
                      onPress={() => p.startChat?.("/skill-creator " + text())}
                    />
                  </If>
                </>
              }
            >
              <Button
                size="small"
                testID="memory-accept"
                label={t("采纳规则", "Accept rule")}
                disabled={blocked()}
                onPress={() => void apply("state", "enabled")}
              />
              <Button
                variant="ghost"
                size="small"
                label={t("忽略", "Ignore")}
                disabled={blocked()}
                onPress={() => void apply("ignore")}
              />
            </If>
          </Actions>
        </If>
        <If when={item.remote}>
          <Note text={[item.remote?.by, item.remote?.source].filter(Boolean).join(" · ")} />
        </If>
        <If when={item.sources.length || item.uses.length}>
          <View>
            <Sources title={t("来源与纠正", "Sources and corrections")} items={item.sources} />
            <Sources title={t("命中任务", "Used in tasks")} items={item.uses} />
          </View>
        </If>
      </>
    );
  }
  function History() {
    return (
      <View style={{ gap: 6 }}>
        <Each of={item?.revisions ?? []}>
          {(row) => (
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                minHeight: controlSize.line,
                gap: 12,
              }}
            >
              <Text style={{ ...toastText(), flex: 1, minWidth: 0, numberOfLines: 1 }}>
                {row().text.replace(/\s+/g, " ")}
              </Text>
              <Text style={toastText()}>{day(row().updated)}</Text>
              <If when={writable()}>
                <Button
                  size="small"
                  variant="secondary"
                  testID={"memory-restore-" + row().version}
                  label={t("恢复", "Restore")}
                  onPress={() => {
                    selectedVersion.set(row().version);
                    mode.set("restore");
                  }}
                />
              </If>
            </View>
          )}
        </Each>
      </View>
    );
  }
  return (
    <LibraryDialog
      title={heading()}
      id="memory-editor"
      busy={c.busy()}
      close={cancel}
      footer={
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
          <If when={!!item && writable() && mode() === "edit" && !history()}>
            <Button
              variant="ghost"
              testID="memory-delete"
              label={t("删除", "Delete")}
              disabled={c.busy()}
              onPress={() => mode.set("delete")}
            />
          </If>
          <If when={!!item?.revisions.length && mode() === "edit" && !history()}>
            <Button
              variant="ghost"
              icon="clock"
              testID="memory-history-toggle"
              label={t("修订历史", "Revision history")}
              disabled={c.busy()}
              onPress={() => history.set(true)}
            />
          </If>
          <View style={{ flex: 1 }} />
          <Button
            label={
              history() && mode() === "edit"
                ? t("返回编辑", "Back")
                : writable()
                  ? t("取消", "Cancel")
                  : t("关闭", "Close")
            }
            variant="secondary"
            disabled={c.busy()}
            onPress={cancel}
          />
          <If when={writable() && (!history() || mode() !== "edit")}>
            <If
              when={mode() === "edit"}
              else={
                <Button
                  variant={mode() === "delete" ? "danger" : "primary"}
                  disabled={c.busy()}
                  testID="memory-confirm"
                  label={mode() === "delete" ? t("确认删除", "Delete") : t("恢复版本", "Restore")}
                  onPress={() => void apply(mode() === "delete" ? "delete" : "rollback")}
                />
              }
            >
              <Button
                testID="memory-save"
                label={t("保存", "Save")}
                disabled={c.busy() || !valid()}
                onPress={save}
              />
            </If>
          </If>
        </View>
      }
    >
      <If when={mode() === "edit" && !history()}>
        <Fields />
        <Details />
      </If>
      <If when={mode() === "edit" && history()}>
        <History />
      </If>
      <If when={mode() !== "edit"}>
        <MemoryTags tags={(mode() === "restore" ? prior() : item)?.tags ?? []} />
        <Preview text={mode() === "restore" ? (prior()?.text ?? "") : (item?.text ?? "")} t={t} />
      </If>
      <Failure c={c} />
    </LibraryDialog>
  );
}

export const statusTone = {
  active: "up",
  paused: "warn",
  ended: "neutral",
  fragment: "info",
} as const;
export function ContextDossier(p: { c: Controller; item: Memory }) {
  const { c, item } = p;
  const { t } = c;
  const groups = new Map<string, Memory[]>();
  for (const row of c.rows()) {
    if (
      row.kind !== "activity" &&
      !(row.kind === "context" && row.status === "fragment" && row.id !== item.id)
    )
      continue;
    const tag = row.tags.find((value) => item.tags.includes(value));
    if (!tag) continue;
    if (!groups.has(tag)) groups.set(tag, []);
    groups.get(tag)!.push(row);
  }
  const dossiers = [...groups].filter(([, rows]) => rows.length > 1);
  const fragments = [...groups.values()].filter((rows) => rows.length === 1).flat();
  function Progress(props: { rows: Memory[] }) {
    return (
      <View style={{ gap: 4 }}>
        <Each of={props.rows.slice(0, 3)}>
          {(row) => (
            <View style={{ gap: 3 }}>
              <Note text={[day(row().date), row().title].filter(Boolean).join(" · ")} />
              <Preview text={row().text} t={t} />
            </View>
          )}
        </Each>
        <If when={props.rows.length > 3}>
          <More title={t("更多进展", "More updates")}>
            <Each of={props.rows.slice(3)}>
              {(row) => (
                <View style={{ gap: 3 }}>
                  <Note text={[day(row().date), row().title].filter(Boolean).join(" · ")} />
                  <Preview text={row().text} t={t} />
                </View>
              )}
            </Each>
          </More>
        </If>
      </View>
    );
  }
  return (
    <>
      <Actions>
        <Badge tone={statusTone[item.status]} label={labels(t)[item.status]} />
        <Note text={day(item.date)} />
        <MemoryTags tags={item.tags} />
      </Actions>
      <View style={{ gap: 4 }}>
        <Text style={toastTitle()}>{t("当前进展", "Current progress")}</Text>
        <Preview text={item.text} t={t} />
      </View>
      <If when={item.nextSteps}>
        <View style={{ gap: 4 }}>
          <Text style={toastTitle()}>{t("下一步", "Next steps")}</Text>
          <Preview text={item.nextSteps!} t={t} />
        </View>
      </If>
      <If when={item.openQuestions}>
        <View style={{ gap: 4 }}>
          <Text style={toastTitle()}>{t("待解决问题", "Open questions")}</Text>
          <Preview text={item.openQuestions!} t={t} />
        </View>
      </If>
      <Each of={dossiers}>
        {(group) => (
          <View style={{ gap: 4 }}>
            <Text style={toastTitle()}>{t("档案", "Dossier") + " · " + group()[0]}</Text>
            <Progress rows={group()[1]} />
          </View>
        )}
      </Each>
      <If when={fragments.length}>
        <View style={{ gap: 4 }}>
          <Text style={toastTitle()}>{t("零散进展", "Scattered progress")}</Text>
          <Progress rows={fragments} />
        </View>
      </If>
    </>
  );
}
