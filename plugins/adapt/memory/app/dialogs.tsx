import { computed, signal, Text, View } from "nsh";
import {
  Badge,
  Button,
  Card,
  dialogText,
  toastTitle,
} from "../../../../client/components/gallery-ui";
import { Choice } from "../../../../client/app/features/providers/controls";
import { Actions, Entry, Field, Note } from "../../../../client/app/pages/layout";
import { LibraryDialog } from "../../../../client/app/pages/library-layout";
import {
  categories,
  labels,
  scopeLabel,
  statuses,
  type Category,
  type Controller,
  type Memory,
  type Source,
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
export function ScopePicker(p: { c: Controller }) {
  const { c } = p;
  return (
    <Choice
      settings
      label={c.t("记忆范围", "Scope")}
      disabled={c.busy()}
      value={c.scope()}
      items={c.scopes().map((scope) => ({ value: scope.id, title: scopeLabel(scope, c.t) }))}
      change={c.select}
    />
  );
}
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
export function JobStatus(p: { c: Controller }) {
  const { job, t } = p.c;
  const states = {
    running: t("分析中", "Analyzing"),
    done: t("分析完成", "Analysis complete"),
    failed: t("分析失败，请检查模型后重试", "Analysis failed. Check the model and retry."),
    cancelled: t("已取消", "Cancelled"),
  };
  return (
    <If when={job()}>
      {(current) => (
        <Note
          error={current().state === "failed"}
          text={states[current().state] + " · " + current().done + " / " + current().total}
        />
      )}
    </If>
  );
}
export function DataDialog(p: {
  c: Controller;
  clear: boolean;
  picker?: boolean;
  close: () => void;
}) {
  const { c } = p;
  const { t, job, busy } = c;
  const from = signal(day(Date.now() - 30 * 86400000));
  const to = signal(day(Date.now()));
  const end = () => {
    const date = new Date(parseDay(to()));
    date.setDate(date.getDate() + 1);
    return date.getTime() - 1;
  };
  const valid = () => parseDay(from()) >= 0 && parseDay(from()) <= end();
  const running = () => job()?.state === "running";
  const title = () =>
    p.clear ? t("清空记忆", "Clear memories") : t("分析历史会话", "Analyze past chats");
  const submit = async () => {
    if (p.clear) {
      if (await c.run("clear", { confirm: c.scope(), revision: c.data()?.revision })) p.close();
    } else if (running()) await c.run("cancel");
    else await c.run("analyze", { from: parseDay(from()), to: end() });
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
            label={p.clear ? t("取消", "Cancel") : t("关闭", "Close")}
            disabled={busy()}
            variant="secondary"
            onPress={p.close}
          />
          <Button
            testID="memory-data-confirm"
            variant={p.clear ? "danger" : "primary"}
            busy={busy()}
            disabled={
              !c.data() ||
              c.selected()?.readOnly ||
              (p.clear ? !c.rows().length : !running() && !valid())
            }
            label={
              p.clear
                ? title()
                : running()
                  ? t("取消分析", "Cancel analysis")
                  : job()?.state === "failed"
                    ? t("重试", "Retry")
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
            <Note
              text={t(
                "使用记忆分析模型提取所选范围内尚未分析的对话。",
                "Use the analysis model on unprocessed conversations in this scope.",
              )}
            />
            <If when={!running()}>
              <Field
                testID="memory-start"
                label={t("开始日期", "From")}
                hint="YYYY-MM-DD"
                value={from()}
                change={from.set}
              />
              <Field
                testID="memory-end"
                label={t("结束日期", "To")}
                hint="YYYY-MM-DD"
                value={to()}
                change={to.set}
              />
              <If when={!valid()}>
                <Note error text={t("请输入有效的日期范围", "Enter a valid date range")} />
              </If>
            </If>
            <JobStatus c={c} />
          </>
        }
      >
        <Note
          error
          text={
            t(
              "将永久删除此范围的记忆、规则和修订记录，无法撤销。共 ",
              "Permanently delete memories, rules and revisions in this scope. Total entries · ",
            ) + c.rows().length
          }
        />
      </If>
      <Failure c={c} retry />
    </LibraryDialog>
  );
}

export function Editor(p: { c: Controller; kind: Category; item?: Memory; close: () => void }) {
  const { c, item } = p;
  const { t } = c;
  const names = () => labels(t);
  const kind = signal<Category>(item?.kind ?? p.kind);
  const status = signal<Status>(item?.status ?? "active");
  const title = signal(item?.title ?? "");
  const text = signal(item?.text ?? "");
  const tags = signal(item?.tags.join(", ") ?? "");
  const nextSteps = signal(item?.nextSteps ?? "");
  const openQuestions = signal(item?.openQuestions ?? "");
  const date = signal(day(item?.date ?? Date.now()));
  const native = () => kind() !== "rule" && ["bot", "room"].includes(c.selected()?.kind ?? "");
  const save = async () => {
    const entry = {
      kind: kind(),
      status: status(),
      title: title(),
      text: text(),
      tags: tags()
        .split(/[,，]/)
        .map((tag) => tag.trim())
        .filter(Boolean),
      nextSteps: nextSteps(),
      openQuestions: openQuestions(),
      date: kind() === "activity" ? parseDay(date()) : (item?.date ?? Date.now()),
    };
    if (await c.run("save", { entry, id: item?.id, version: item?.version })) p.close();
  };
  return (
    <LibraryDialog
      id="memory-editor"
      title={item ? t("编辑记忆", "Edit memory") : t("添加记忆", "Add memory")}
      busy={c.busy()}
      close={p.close}
      footer={
        <Actions end>
          <Button
            variant="secondary"
            label={t("取消", "Cancel")}
            disabled={c.busy()}
            onPress={p.close}
          />
          <Button
            testID="memory-save"
            label={t("保存", "Save")}
            busy={c.busy()}
            disabled={
              !text().trim() ||
              text().length > (native() ? 300 : 4000) ||
              (kind() === "activity" && !(parseDay(date()) >= 0))
            }
            onPress={save}
          />
        </Actions>
      }
    >
      <Choice
        label={t("分类", "Category")}
        items={categories
          .filter((id) => !item || (id === "rule") === (item.kind === "rule"))
          .map((id) => ({ value: id, title: names()[id] }))}
        value={kind()}
        change={(value) => kind.set(value as Category)}
      />
      <Field label={t("标题", "Title")} value={title()} change={title.set} testID="memory-title" />
      <Field
        label={t("内容", "Content")}
        value={text()}
        multiline={!native()}
        change={text.set}
        testID="memory-text"
      />
      <If when={native()}>
        <Note text={text().length + " / 300"} />
      </If>
      <Field
        label={t("标签", "Tags")}
        hint={t("用逗号分隔", "Separated by commas")}
        value={tags()}
        change={tags.set}
      />
      <If when={kind() === "activity"}>
        <Field label={t("日期", "Date")} hint="YYYY-MM-DD" value={date()} change={date.set} />
      </If>
      <If when={kind() === "context"}>
        <Choice
          label={t("状态", "Status")}
          items={statuses.map((id) => ({ value: id, title: names()[id] }))}
          value={status()}
          change={(value) => status.set(value as Status)}
        />
        <Field
          label={t("下一步", "Next steps")}
          value={nextSteps()}
          change={nextSteps.set}
          testID="memory-next"
        />
        <Field
          label={t("待解决问题", "Open questions")}
          value={openQuestions()}
          change={openQuestions.set}
          testID="memory-questions"
        />
      </If>
      <Failure c={c} />
    </LibraryDialog>
  );
}

function ContextDossier(p: { c: Controller; item: Memory }) {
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
    const expanded = signal(false);
    return (
      <View style={{ gap: 8 }}>
        <Each of={expanded() ? props.rows : props.rows.slice(0, 3)}>
          {(row) => (
            <View style={{ gap: 4 }}>
              <Note text={[day(row().date), row().title].filter(Boolean).join(" · ")} />
              <Text style={dialogText()}>{row().text}</Text>
            </View>
          )}
        </Each>
        <If when={props.rows.length > 3}>
          <Button
            variant="ghost"
            size="small"
            label={expanded() ? t("收起", "Collapse") : t("展开全部", "Show all")}
            onPress={() => expanded.set(!expanded())}
          />
        </If>
      </View>
    );
  }
  return (
    <>
      <Badge label={labels(t)[item.status]} />
      <If when={item.nextSteps}>
        <Card title={t("下一步", "Next steps")}>
          <Text style={dialogText()}>{item.nextSteps}</Text>
        </Card>
      </If>
      <If when={item.openQuestions}>
        <Card title={t("待解决问题", "Open questions")}>
          <Text style={dialogText()}>{item.openQuestions}</Text>
        </Card>
      </If>
      <Each of={dossiers}>
        {(group) => (
          <Card title={t("档案", "Dossier") + " · " + group()[0]}>
            <Progress rows={group()[1]} />
          </Card>
        )}
      </Each>
      <If when={fragments.length}>
        <Card title={t("零散进展", "Scattered progress")}>
          <Progress rows={fragments} />
        </Card>
      </If>
    </>
  );
}

export function Details(p: {
  c: Controller;
  item: Memory;
  close: () => void;
  edit: () => void;
  startChat?: (prompt?: string) => void;
  openSession?: (id: string) => void;
}) {
  const { c, item } = p;
  const { t } = c;
  const removing = signal(false);
  const version = signal<number | undefined>(undefined);
  const previous = computed(() => item.revisions.find((row) => row.version === version()));
  const writable = () => !c.selected()?.readOnly;
  const apply = async (action: string, value?: string) => {
    if (await c.run(action, { id: item.id, version: item.version, target: version(), value }))
      p.close();
  };
  function Sources(props: { title: string; items: Source[] }) {
    return (
      <If when={!!props.items.length}>
        <Card title={props.title} flush>
          <Each of={props.items}>
            {(source) => {
              const title = () =>
                [
                  day(source().time),
                  source().correction ? t("用户纠正", "Correction") : "",
                  source().session,
                  "#" + (source().seq ?? source().turn),
                ]
                  .filter(Boolean)
                  .join(" · ");
              return (
                <If
                  when={!!p.openSession && !["room", "bot"].includes(c.selected()?.kind ?? "")}
                  else={
                    <View style={{ gap: 4, padding: 12 }}>
                      <Note text={title()} />
                      <Text style={dialogText()}>{source().text}</Text>
                    </View>
                  }
                >
                  <Entry
                    icon="chat"
                    title={title()}
                    detail={source().text}
                    onPress={() => p.openSession?.(source().session)}
                  />
                </If>
              );
            }}
          </Each>
        </Card>
      </If>
    );
  }
  const confirm = () => removing() || !!previous();
  return (
    <LibraryDialog
      id="memory-details"
      title={
        removing()
          ? t("删除这条记忆？", "Delete this memory?")
          : previous()
            ? t("回滚到此版本？", "Restore this version?")
            : item.title || labels(t)[item.kind]
      }
      busy={c.busy()}
      close={p.close}
      footer={
        <Actions end>
          <If
            when={confirm()}
            else={
              <>
                <If when={writable()}>
                  <Button
                    testID="memory-delete"
                    variant="ghost"
                    label={t("删除", "Delete")}
                    disabled={c.busy()}
                    onPress={() => removing.set(true)}
                  />
                  <Button
                    testID="memory-edit"
                    variant="secondary"
                    label={t("编辑", "Edit")}
                    disabled={c.busy()}
                    onPress={p.edit}
                  />
                </If>
                <Button label={t("关闭", "Close")} disabled={c.busy()} onPress={p.close} />
              </>
            }
          >
            <Button
              variant="secondary"
              label={t("取消", "Cancel")}
              disabled={c.busy()}
              onPress={() => {
                removing.set(false);
                version.set(undefined);
              }}
            />
            <Button
              testID="memory-confirm"
              variant={removing() ? "danger" : "primary"}
              busy={c.busy()}
              label={removing() ? t("删除", "Delete") : t("回滚", "Restore")}
              onPress={() => apply(removing() ? "delete" : "rollback")}
            />
          </If>
        </Actions>
      }
    >
      <Text style={dialogText()}>{previous()?.text ?? item.text}</Text>
      <Failure c={c} />
      <If when={!confirm()}>
        <Actions>
          <Badge label={labels(t)[item.kind]} />
          <Each of={item.tags}>{(tag) => <Badge label={tag()} />}</Each>
          <Note text={day(item.date)} />
        </Actions>
        <If when={item.kind === "context"}>
          <ContextDossier c={c} item={item} />
        </If>
        <If when={item.kind === "rule" && writable()}>
          <Actions>
            <If
              when={item.state === "pending"}
              else={
                <>
                  <Button
                    variant="secondary"
                    disabled={c.busy()}
                    label={item.state === "enabled" ? t("停用", "Disable") : t("启用", "Enable")}
                    onPress={() =>
                      apply("state", item.state === "enabled" ? "disabled" : "enabled")
                    }
                  />
                  <If when={!!p.startChat}>
                    <Button
                      variant="secondary"
                      icon="spark"
                      label={t("转为技能草稿", "Draft skill")}
                      onPress={() => p.startChat?.("/skill-creator " + item.text)}
                    />
                  </If>
                </>
              }
            >
              <Button
                variant="secondary"
                label={t("忽略", "Ignore")}
                disabled={c.busy()}
                onPress={() => apply("ignore")}
              />
              <Button
                testID="memory-accept"
                label={t("采纳规则", "Accept rule")}
                busy={c.busy()}
                onPress={() => apply("state", "enabled")}
              />
            </If>
          </Actions>
        </If>
        <If when={item.remote}>
          <Note text={[item.remote?.by, item.remote?.source].filter(Boolean).join(" · ")} />
        </If>
        <Sources title={t("来源与纠正", "Sources and corrections")} items={item.sources} />
        <Sources title={t("命中任务", "Used in tasks")} items={item.uses} />
        <If when={item.revisions.length > 0}>
          <Text style={toastTitle()}>{t("修订历史", "Revision history")}</Text>
          <Each of={item.revisions}>
            {(row) => (
              <Card>
                <Note text={day(row().updated) + " · v" + row().version} />
                <Text style={dialogText()}>{row().text}</Text>
                <If when={writable()}>
                  <Button
                    variant="secondary"
                    label={t("回滚", "Restore")}
                    onPress={() => version.set(row().version)}
                  />
                </If>
              </Card>
            )}
          </Each>
        </If>
      </If>
    </LibraryDialog>
  );
}
