import { Text, View } from "nsh";
import { Button as NativeButton } from "nsh/base";
import {
  Badge,
  Button,
  colors,
  Icon,
  toastText,
  toastTitle,
} from "../../../../client/components/gallery-ui";
import { Actions, Note } from "../../../../client/app/pages/layout";
import {
  feedback,
  label,
  rowHeight,
  rowStyle,
} from "../../../../client/app/features/sessions/controls";
import { identityLabels, labels, type Controller, type Memory } from "../controller";
import { day } from "./dialogs";
import { MemoryTags } from "./tags";

export const icons = {
  overview: "bulb",
  activity: "clock",
  context: "folder",
  identity: "person",
  preference: "sliders",
  rule: "spark",
  facts: "document",
  people: "person",
  groups: "chat",
  decisions: "check-circle",
} as const;
const singleLine = (value: string) => value.replace(/\s+/g, " ").trim();
export function RecordRow(p: {
  c: Controller;
  row: Memory;
  compact: boolean;
  active: boolean;
  timeline: boolean;
  last: boolean;
  overview: boolean;
  summary?: boolean;
  open: () => void;
}) {
  const { c } = p;
  const { t } = c;
  const row = () => p.row;
  const heading = () => singleLine(row().title || row().text);
  const preview = () => (row().title && row().title !== row().text ? singleLine(row().text) : "");
  const rule = () => row().kind === "rule";
  const pending = () => row().state === "pending";
  const corrections = () => row().sources.filter((s) => s.correction).length;

  const type = () => row().section ?? row().kind;
  const writable = () => !c.selected()?.readOnly;
  const date = () => day(row().date);
  const title = () =>
    row().kind === "identity" && !row().section
      ? identityLabels(t)[row().identityType ?? "personal"]
      : labels(t)[type()];
  function State() {
    return (
      <>
        <If when={rule()}>
          <Badge
            tone={pending() ? "warn" : row().state === "enabled" ? "up" : "neutral"}
            label={
              pending()
                ? t("待审核", "Pending")
                : row().state === "enabled"
                  ? t("已启用", "Enabled")
                  : t("已停用", "Disabled")
            }
          />
        </If>
        <If when={row().remote?.expired}>
          <Badge tone="warn" label={t("已过期", "Expired")} />
        </If>
      </>
    );
  }
  return (
    <If when={p.compact} else={<Details />}>
      <NativeButton
        {...feedback(p.active)}
        style={rowStyle(p.active)}
        testID={"memory-open-" + row().id}
        accessibilityLabel={heading()}
        onPress={p.open}
      >
        <Icon name={icons[type()]} size={16} tint={colors.muted} />
        <If when={p.summary}>
          <Text style={toastText()}>{labels(t)[type()]}</Text>
        </If>
        <Text style={label()}>{p.summary ? singleLine(row().text) : heading()}</Text>
        <State />
        <If when={p.overview && !rule()}>
          <Note text={date().slice(5)} />
        </If>
      </NativeButton>
    </If>
  );
  function Details() {
    return (
      <View style={{ flexDirection: "row", gap: 12 }}>
        <If when={p.timeline}>
          <View style={{ alignItems: "center", paddingTop: 10, gap: 4 }}>
            <Icon name={icons[type()]} tint={colors.muted} size={16} />
            <If when={!p.last}>
              <View class="bg-border" style={{ flex: 1, width: 1, marginBottom: 2 }} />
            </If>
          </View>
        </If>
        <View style={{ flex: 1, minWidth: 0, paddingBottom: 6 }}>
          <NativeButton
            testID={"memory-open-" + row().id}
            accessibilityLabel={heading()}
            onPress={p.open}
            {...feedback()}
            style={{
              ...rowStyle(),
              height: undefined,
              minHeight: rowHeight,
              flexDirection: "column",
              alignItems: "stretch",
              paddingVertical: 7,
              marginLeft: -8,
            }}
          >
            <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
              <Text style={{ ...toastTitle(), numberOfLines: 1, flexShrink: 1, minWidth: 0 }}>
                {heading()}
              </Text>
              <If when={row().kind === "identity" && !c.mesh()}>
                <Badge label={title()} />
              </If>
              <State />
              <View style={{ flex: 1 }} />
              <If when={!p.timeline || row().kind === "identity"}>
                <Note text={date().slice(5)} />
              </If>
            </View>
            <If when={!!preview()}>
              <Text style={{ ...toastText(), numberOfLines: 2 }}>{preview()}</Text>
            </If>
            <MemoryTags tags={row().tags} />
          </NativeButton>
          <If when={rule() && (!!corrections() || (pending() && writable()))}>
            <Actions>
              <If when={!!corrections()}>
                <Note text={corrections() + t(" 次纠正", " corrections")} />
              </If>
              <If when={pending() && writable()}>
                <Button
                  size="small"
                  variant="secondary"
                  disabled={c.busy()}
                  label={t("采纳规则", "Accept rule")}
                  onPress={() =>
                    void c.run("state", { id: row().id, version: row().version, value: "enabled" })
                  }
                />
                <Button
                  size="small"
                  variant="ghost"
                  disabled={c.busy()}
                  label={t("忽略", "Ignore")}
                  onPress={() => void c.run("ignore", { id: row().id, version: row().version })}
                />
              </If>
            </Actions>
          </If>
        </View>
      </View>
    );
  }
}
