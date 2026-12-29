import { computed, linkedSignal, signal, View } from "nsh";
import { Bar, Cell, Grid, Plot, PlotAxis } from "nsh/base/plot";
import { alpha, colors, focusRing, Legend, plotAxisText, plotCrossLine, plotGrid } from "../../../components/gallery-ui/index";
import type { UsageActivityView, UsageBucket } from "../../../shared/usage";
import { Actions, Note, type translator } from "../../pages/layout";

type Translate = ReturnType<typeof translator>;

export function tokens(value: number) {
  if (value < 1000) return String(value);
  const millions = value >= 999500;
  const scaled = value / (millions ? 1000000 : 1000);
  return scaled.toFixed(scaled >= 99.95 ? 0 : 1) + (millions ? "M" : "K");
}

export function bucketLabel(iso: string, hourly: boolean, t: Translate) {
  const date = new Date(iso);
  const pad = (value: number) => String(value).padStart(2, "0");
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const label = t(`${month}月${day}日`, `${pad(month)}-${pad(day)}`);
  return hourly ? `${label} ${pad(date.getHours())}:00` : label;
}

const heading = { flexDirection: "row", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 8 } as const;

export function UsageTrend(p: { buckets: UsageBucket[]; hourly: boolean; compact: boolean; t: Translate }) {
  const hover = linkedSignal<number | null>(() => { void p.buckets; return null; });
  const title = () => p.hourly ? p.t("每小时用量", "Hourly usage") : p.t("每日用量", "Daily usage");
  const selected = computed(() => {
    const bucket = p.buckets[hover() ?? -1];
    if (!bucket) return "";
    const input = tokens(bucket.inputTokens);
    const output = tokens(bucket.outputTokens);
    const total = tokens(bucket.inputTokens + bucket.outputTokens);
    return bucketLabel(bucket.bucket, p.hourly, p.t) + p.t(` · 输入 ${input} · 输出 ${output} · 共计 ${total}`, ` · In ${input} · Out ${output} · Total ${total}`);
  });
  const label = (value: number) => {
    const row = p.buckets[Math.round(value)];
    if (!row) return "";
    const text = bucketLabel(row.bucket, p.hourly, p.t);
    return p.hourly ? text.slice(-5) : text;
  };
  const inputColor = () => alpha(colors.info, 0.36);
  return <View testID="usage-trend" style={{ gap: 8 }}>
    <View style={heading}>
      <Note text={title()} />
      <If when={selected()} else={<Actions>
        <Legend label={p.t("输出", "Output")} color={colors.info} />
        <Legend label={p.t("输入", "Input")} color={inputColor()} />
      </Actions>}><Note text={selected()} /></If>
    </View>
    <View style={{ paddingLeft: 48, paddingRight: 12, paddingTop: 8, paddingBottom: 24 }}>
      <Plot data={p.buckets} xScale={{ type: "band", paddingInner: 0.38, paddingOuter: 0.14, maxBandWidth: 40 }}
        yScale={{ type: "linear", domain: p.buckets.some(row => row.inputTokens + row.outputTokens > 0) ? undefined : [0, 1] }}
        {...plotCrossLine({ band: true })} accessibilityLabel={title()} accessibilityValue={{ text: selected() }}
        focusVisibleStyle={focusRing()} onHoverChange={({ index }) => hover.set(index)} style={{ width: "100%", height: 140 }}>
        <Grid ticks={4} style={{ ...plotGrid(), strokeDasharray: "3 3" }} />
        <PlotAxis placement="left" ticks={4} format={value => tokens(Math.round(value))} labelStyle={{ ...plotAxisText(), paddingRight: 8 }} />
        <PlotAxis ticks={Math.min(p.compact ? 3 : 6, p.buckets.length)} format={label} labelStyle={{ ...plotAxisText(), paddingTop: 8 }} />
        <Bar stack="tokens" value="inputTokens" cornerRadii={{ bottomLeft: 3, bottomRight: 3 }} inactiveOpacity={0.42} style={{ fill: inputColor() }} />
        <Bar stack="tokens" value="outputTokens" cornerRadii={{ topLeft: 3, topRight: 3 }} inactiveOpacity={0.42} style={{ fill: colors.info }} />
      </Plot>
    </View>
  </View>;
}

export function UsageCalendar(p: { activity: UsageActivityView; t: Translate }) {
  const hover = linkedSignal<number | null>(() => { void p.activity; return null; });
  const width = signal(0);
  const padding = 0.22;
  const height = () => width() ? width() * (7 - padding) / (p.activity.weekCount - padding) : 100;
  const title = () => p.t("活动日历", "Activity calendar");
  const weeks = computed(() => Array.from({ length: p.activity.weekCount }, (_, index) => String(index)));
  const weekdays = () => p.t("一 二 三 四 五 六 日", "Mon Tue Wed Thu Fri Sat Sun").split(" ");
  const cells = computed(() => p.activity.days.flatMap((day, index) => day.inRange ? [{
    ...day, week: String(Math.floor(index / 7)), weekday: weekdays()[index % 7], level: String(day.level),
  }] : []));
  const months = computed(() => p.activity.monthHeaders.map(header => ({
    week: header.weekIndex,
    label: p.t(`${header.monthIndex + 1}月`, "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ")[header.monthIndex]),
  })));
  const selected = computed(() => {
    const day = cells()[hover() ?? -1];
    return day ? `${day.key} · ${day.tokens} Token` : `${p.activity.startDate} – ${p.activity.endDate}`;
  });
  const ramp = () => [colors.line, alpha(colors.info, 0.26), alpha(colors.info, 0.48), alpha(colors.info, 0.72), colors.info];
  return <View testID="usage-activity-heatmap" style={{ gap: 8 }}>
    <View style={heading}>
      <Note text={title()} />
      <Note text={p.t(`活跃 ${p.activity.activeDays} 天`, `${p.activity.activeDays} active days`)} />
    </View>
    <View style={{ marginLeft: 32, marginTop: 20, marginRight: 8 }} onLayout={event => width.set(event.bounds.size.width)}>
      <Plot data={cells()} xScale={{ type: "band", domain: weeks(), paddingInner: padding, paddingOuter: 0 }}
        yScale={{ type: "band", domain: weekdays(), paddingInner: padding, paddingOuter: 0 }}
        colorScale={{ type: "ordinal", domain: ["0", "1", "2", "3", "4"], range: ramp() }}
        accessibilityLabel={title()} accessibilityValue={{ text: selected() }} onHoverChange={({ index }) => hover.set(index)}
        style={{ width: "100%", height: height() }} focusVisibleStyle={focusRing()}>
        <Cell x="week" y="weekday" color="level" cornerRadii={2} hoverCellStyle={{ borderWidth: 1.5, borderColor: colors.text, borderRadius: 2 }} />
        <PlotAxis placement="top" tickValues={months().map(month => month.week)} format={value => months().find(month => month.week === value)?.label ?? ""}
          labelStyle={{ ...plotAxisText(), paddingBottom: 6 }} />
        <PlotAxis placement="left" tickValues={[0, 2, 4]} labelStyle={{ ...plotAxisText(), paddingRight: 6 }} />
      </Plot>
    </View>
    <View style={heading}>
      <Note text={selected()} />
      <Actions><Note text={p.t("少", "Less")} /><Each of={ramp()}>{color => <Legend color={color()} label="" />}</Each><Note text={p.t("多", "More")} /></Actions>
    </View>
  </View>;
}
