import { MarkdownView, markdownForDisplay } from "../markdown-link";
import { batch, computed, effect, signal, Text, View, type JSX } from "nsh";
import { Button as BaseButton, Collapsible, Input, Slider } from "nsh/base";
import { Area, Bar, Grid, Line, Pie, Plot } from "nsh/base/plot";
import type { DshStore } from "../../shared/app-store";
import { Button, colors, Icon, inputLook, Meter, sliderLook, terminal } from "../gallery-ui/index";
import { ChoiceRows } from "./interaction-cards";

type Data = Record<string, unknown>;
type Translate = (en: string, zh: string) => string;
const object = (v: unknown): Data => v && typeof v === "object" && !Array.isArray(v) ? v as Data : {};
const list = (v: unknown): unknown[] => Array.isArray(v) ? v : [];
const text = (v: unknown) => typeof v === "string" || typeof v === "number" ? String(v) : "";
const flat = (v: unknown) => text(v).replace(/\s*[\r\n]+\s*/g, " ").trim();
const number = (v: unknown, fallback = 0) => text(v).trim() && Number.isFinite(Number(v)) ? Number(v) : fallback;
const options = (v: unknown) => list(v).slice(0, 8).map((entry) => ({
  label: flat(object(entry).label ?? entry), description: text(object(entry).description) || null,
}));

// Model-supplied expressions never run as JavaScript. Parse only bounded
// numeric expressions and read own data fields, without property calls.
function calculate(source: string, data: Data): number {
  if (!source || source.length > 256) return NaN;
  const tokens = source.match(/(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|[A-Za-z_]\w*(?:\.\w+|\[\d+\])*|[=!<>]=|\S/g) ?? [];
  if (tokens.length > 128) return NaN;
  let at = 0;
  const take = (s: string) => tokens[at] === s && !!(++at);
  const precedence: Record<string, number> = { "==": 1, "!=": 1, "<": 1, ">": 1, "<=": 1, ">=": 1, "+": 2, "-": 2, "*": 3, "/": 3, "%": 3, "^": 4 };
  function expression(min: number, depth: number): number {
    if (depth > 16 || at >= tokens.length) return NaN;
    const token = tokens[at++];
    let n: number;
    if (token === "(" || token === "-" || token === "+") {
      n = expression(token === "(" ? 1 : 4, depth + 1);
      if (token === "(" && !take(")")) return NaN;
      if (token === "-") n = -n;
    } else if (take("(")) {
      const args = [expression(1, depth + 1)];
      while (args.length < 8 && take(",")) args.push(expression(1, depth + 1));
      if (!take(")")) return NaN;
      const [a, b, c] = args;
      if (token === "if") n = !Number.isFinite(a) ? NaN : a ? b : c;
      else if (token === "clamp") n = Math.min(c, Math.max(b, a));
      else if (token === "round") { const f = 10 ** (b ?? 0); n = Math.round(a * f) / f; }
      else {
        const fn: Record<string, (...args: number[]) => number> = {
          abs: Math.abs, min: Math.min, max: Math.max, floor: Math.floor, ceil: Math.ceil, sign: Math.sign,
          sqrt: Math.sqrt, pow: Math.pow, exp: Math.exp, ln: Math.log, log: Math.log10, sin: Math.sin,
          cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, atan2: Math.atan2, hypot: Math.hypot,
        };
        n = Object.hasOwn(fn, token) ? fn[token](...args) : NaN;
      }
    } else if (/^[.0-9]/.test(token)) n = Number(token);
    else if (token === "pi" || token === "e") n = token === "pi" ? Math.PI : Math.E;
    else {
      let value: unknown = data;
      for (const field of token.replace(/^data\./, "").replace(/\[(\d+)\]/g, ".$1").split(".")) {
        if (!value || typeof value !== "object" || !Object.hasOwn(value, field)) return NaN;
        value = (value as Data)[field];
      }
      n = typeof value === "boolean" ? +value : number(value, NaN);
    }
    while (Object.hasOwn(precedence, tokens[at]) && precedence[tokens[at]] >= min) {
      const op = tokens[at++];
      const rhs = expression(precedence[op] + (op === "^" ? 0 : 1), depth + 1);
      if (!Number.isFinite(rhs) || !Number.isFinite(n)) return NaN;
      switch (op) {
        case "+": n += rhs; break;
        case "-": n -= rhs; break;
        case "*": n *= rhs; break;
        case "/": n /= rhs; break;
        case "%": n %= rhs; break;
        case "^": n **= rhs; break;
        case "==": n = +(n === rhs); break;
        case "!=": n = +(n !== rhs); break;
        case "<": n = +(n < rhs); break;
        case ">": n = +(n > rhs); break;
        case "<=": n = +(n <= rhs); break;
        case ">=": n = +(n >= rhs); break;
      }
    }
    return Number.isFinite(n) ? n : NaN;
  }
  const answer = expression(1, 0);
  return at === tokens.length ? answer : NaN;
}

function Source(props: { value: unknown }) {
  return <View selectable><Text class="font-mono text-xs text-muted-foreground">{JSON.stringify(props.value, null, 2)}</Text></View>;
}

function Rows(props: { rows: unknown[] }) {
  return <View selectable class="gap-1">
    <Each of={props.rows} key="index">{(item) => (
      <View class="flex-row gap-2 py-1">
        <Each of={Array.isArray(item()) ? list(item()).slice(0, 8) : [object(item()).label ?? object(item()).title ?? object(item()).key ?? item(), object(item()).value ?? object(item()).detail ?? object(item()).subtitle]} key="index">
          {(cell, i) => <Text class={i() ? "flex-1 text-sm text-foreground" : "flex-1 text-sm text-muted-foreground"}>{text(cell)}</Text>}
        </Each>
      </View>
    )}</Each>
  </View>;
}

function Chart(props: { node: Data; data: () => Data; value: (v: unknown) => string }) {
  const { node, value } = props;
  const kind = text(node.kind) || "bar";
  const categories = list(node.categories).slice(0, 60);
  const raw = node.series ?? node.values;
  const series = !Array.isArray(raw) || raw.every((e) => !e || typeof e !== "object") ? [raw] : raw;
  const entries = series.slice(0, 6).map((entry) => {
    const it = object(entry);
    return { name: text(it.name), kind: text(it.kind) || kind, values: list(it.values ?? entry).slice(0, 60) };
  });
  if (node.type === "plot") {
    const [a, b] = list(node.x);
    const left = number(a, -10), right = number(b, 10);
    const curves = (Array.isArray(node.fn) ? node.fn : [node.fn]).slice(0, 4);
    return <View class="gap-2">{curves.map((curve) => {
      const fn = text(object(curve).fn ?? curve);
      const rows = computed(() => Array.from({ length: terminal ? 11 : 161 }, (_, i) => {
        const x = left + (right - left) * i / (terminal ? 10 : 160);
        const y = calculate(fn, { ...props.data(), x });
        return { x, y: Number.isFinite(y) ? y : null };
      }));
      return <View><Text class="font-mono text-sm text-foreground">{text(object(curve).name) || fn}</Text>
        {terminal ? <Rows rows={rows().map(({ x, y }) => [x, y ?? "—"])} /> :
          <Plot data={rows()} x="x" xScale={{ type: "linear" }} style={{ height: 160 }}>
            <Grid y={[0]} style={{ stroke: colors.muted }} /><Line y="y" curve="linear" style={{ stroke: colors.text, strokeWidth: 2 }} />
          </Plot>}
        <Text class="text-xs text-muted-foreground">{`${left} … ${right}`}</Text>
      </View>;
    })}</View>;
  }
  if (kind === "gauge") return <View class="gap-2"><Text class="text-foreground">{`${text(node.label)} ${value(node.value)}${text(node.unit)}`}</Text>
    <Meter value={(number(value(node.value)) - number(node.min)) / (number(node.max, 100) - number(node.min) || 1)} /></View>;
  if (!entries.length || !entries[0].values.length || !["line", "bar", "area", "pie", "donut", "column"].includes(kind)) return <Source value={node} />;
  return <View class="gap-2">{entries.map((entry) => {
    const rows = computed(() => entry.values.map((sample, i) => {
      const n = number(value(sample), NaN);
      return { label: text(categories[i]) || `${i + 1}`, amount: Number.isFinite(n) ? n : null };
    }));
    const index = signal<number | null>(null);
    const selected = () => rows()[index() ?? rows().length - 1];
    const pie = entry.kind === "pie" || entry.kind === "donut";
    return <View class="gap-1">
      <Text class="text-sm font-medium text-foreground">{`${entry.name}  ${selected()?.label ?? ""}  ${selected()?.amount ?? "—"}${text(node.unit)}`}</Text>
      {terminal ? <Rows rows={rows().map((r) => [r.label, r.amount ?? "—"])} /> :
        <Plot data={rows()} style={{ height: 138 }} xScale={{ type: "band", paddingInner: 0.24 }} onHoverChange={({ index: i }) => index.set(i)}>
          {pie ? <Pie value="amount" innerRadius={entry.kind === "donut" ? "55%" : 0} padAngle={0.02}
            sliceClass={(_, i) => ["fill-foreground", "fill-foreground/70", "fill-foreground/40", "fill-foreground/20"][i % 4]} /> :
            entry.kind === "line" ? <Line y="amount" curve="linear" style={{ stroke: colors.text, strokeWidth: 2 }} /> :
            entry.kind === "area" ? <Area y1="amount" style={{ fill: colors.muted }} /> :
            <Bar value="amount" cornerRadii={3} style={{ fill: colors.text }} />}
        </Plot>}
      <If when={!terminal}><Text class="text-xs text-muted-foreground">{rows().map((r) => r.label).join(" · ")}</Text></If>
    </View>;
  })}<Text class="text-xs text-muted-foreground">{text(node.caption)}</Text></View>;
}

function Timer(props: { node: Data; value: (v: unknown) => string; t: Translate }) {
  const { node, t } = props;
  const until = Date.parse(text(node.until));
  const fixed = Number.isFinite(until);
  const length = () => (number(props.value(node.seconds)) + 60 * number(props.value(node.minutes))) * 1000;
  const start = signal(0), elapsed = signal(0), now = signal(Date.now());
  const spent = () => elapsed() + (start() ? now() - start() : 0);
  const left = () => fixed ? until - now() : length() ? length() - spent() : spent();
  const done = () => !fixed && length() > 0 && left() <= 0;
  const display = () => {
    const seconds = Math.max(0, Math.ceil(left() / 1000));
    return done() ? t("Time’s up", "时间到") : `${Math.floor(seconds / 3600)}:${String(Math.floor(seconds / 60) % 60).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  };
  effect(() => {
    if (!fixed && !start()) return;
    const ticker = setInterval(() => {
      now.set(Date.now());
      if (done() || (fixed && left() <= 0)) clearInterval(ticker);
    }, 250);
    return () => clearInterval(ticker);
  });
  function toggle() {
    if (start()) { elapsed.set(spent()); start.set(0); }
    else { now.set(Date.now()); start.set(now()); }
  }
  return <View class="flex-row items-center gap-2">
    <Text class="flex-1 text-foreground tabular-nums">{`${text(node.label)}  ${display()}`}</Text>
    <If when={!fixed}>
      <Button size="small" disabled={done()} label={start() ? t("Pause", "暂停") : t("Start", "开始")} onPress={toggle} />
      <Button size="small" variant="ghost" label={t("Reset", "重置")} onPress={() => { start.set(0); elapsed.set(0); }} />
    </If>
  </View>;
}

type Reply = { t: Translate; send: (body: string) => void; locked: () => boolean };

function Options(props: { node: Data; reply: Reply }) {
  const { node, reply } = props;
  const { t } = reply;
  const quiz = node.type === "quiz", checklist = node.type === "checklist";
  const items = checklist ? list(node.items).slice(0, 30).map((entry) => ({ label: text(object(entry).label ?? entry), description: text(object(entry).detail) || null })) : options(node.options);
  const selected = signal<number[]>(checklist ? list(node.items).slice(0, 30).flatMap((e, i) => object(e).done ? [i] : []) : []);
  const custom = signal("");
  const checked = signal(false);
  const multi = checklist || node.multi === true || Array.isArray(node.answer);
  const labels = () => items.filter((_, i) => selected().includes(i)).map((x) => x.label);
  const answers = (Array.isArray(node.answer) ? node.answer : [node.answer]).map((v) => typeof v === "number" ? v : items.findIndex((o) => o.label === v));
  const correct = () => selected().length === answers.length && answers.every((i) => selected().includes(i));
  function submit() {
    if (quiz) { checked.set(true); return; }
    const body = [];
    if (labels().length) body.push(t("Select: ", "选择：") + labels().join("、"));
    if (flat(custom())) body.push(t("Other: ", "其他：") + flat(custom()));
    if (body.length) reply.send(body.join("\n"));
  }
  return <View class="gap-2">
    <If when={node.question}><Text class="font-semibold text-foreground">{text(node.question)}</Text></If>
    <If when={checklist}><Meter value={selected().length / (items.length || 1)} /></If>
    <ChoiceRows label={text(node.question ?? node.label)} options={items} multi={multi} selected={selected()}
      disabled={quiz ? checked() : !checklist && reply.locked()} change={(values) => { selected.set(values); if (quiz && !multi) checked.set(true); }} />
    <If when={!quiz && !checklist && !!node.freetext}>
      <Input {...inputLook()} placeholder={text(node.freetext) || t("Other", "其他")} value={custom()} readonly={reply.locked()} onChange={({ value }) => custom.set(value)} />
    </If>
    <If when={checklist}>
      <View class="flex-row items-center"><Text class="flex-1 text-muted-foreground">{`${selected().length} / ${items.length}`}</Text>
        <Button size="small" variant="ghost" label={t("Clear", "清空勾选")} onPress={() => selected.set([])} /></View>
    </If>
    <If when={!checklist && (!quiz || (multi && !checked()))}>
      <Button size="small" label={quiz ? t("Check answer", "核对答案") : t("Reply", "回复")}
        disabled={(!quiz && reply.locked()) || (!selected().length && !custom().trim())} onPress={submit} />
    </If>
    <If when={quiz && checked()}>
      <Text class="font-semibold text-foreground">{correct() ? t("Correct", "回答正确") : t("Incorrect", "回答错误")}</Text>
      <MarkdownView markdown={markdownForDisplay(text(node.explain) ?? "", false, t("Incomplete link", "链接不完整"))} />
      <If when={!correct()}><Button size="small" variant="secondary" label={t("Try again", "再试一次")} onPress={() => { checked.set(false); selected.set([]); }} /></If>
    </If>
  </View>;
}

const controls = new Set(["textField", "number", "stepper", "slider", "toggle", "date", "time", "rating", "select", "segmented", "chips"]);
type Field = { node: Data; key: string };
function fieldValue(field: Field, data: Data, t: Translate) {
  const { node, key } = field;
  const value = data[key];
  if (node.type === "toggle") return value ? t("Yes", "是") : t("No", "否");
  if (node.options) {
    const chosen = Array.isArray(value) ? value : [value];
    return list(node.options).filter((opt) => chosen.includes(object(opt).value ?? object(opt).label ?? opt))
      .map((opt) => text(object(opt).label ?? opt)).join("、");
  }
  const unit = text(node.unit ?? node.suffix);
  return `${text(node.prefix)}${text(value)}${/^[a-zA-Z\u4e00-\u9fff]/.test(unit) ? " " : ""}${unit}`;
}

function FieldControl(props: { field: Field; read: () => Data; edit: (key: string, value: unknown) => void; locked: () => boolean; t: Translate }) {
  const { field, read, locked, t } = props;
  const { node, key } = field;
  const label = flat(node.label);
  const current = () => read()[key];
  const write = (v: unknown) => { if (!locked()) props.edit(key, v); };
  const min = number(node.min), max = number(node.max, node.type === "rating" ? 5 : 100), step = number(node.step, 1);
  if (node.type === "toggle") return <ChoiceRows label={label} options={[{ label, description: null }]} multi selected={current() ? [0] : []} disabled={locked()} change={(values) => write(!!values.length)} />;
  if (node.options) {
    const opts = list(node.options).slice(0, 8).map((opt) => object(opt).value ?? object(opt).label ?? opt);
    const multi = node.multi === true;
    const selected = () => opts.flatMap((opt, i) => (multi ? list(current()) : [current()]).includes(opt) ? [i] : []);
    return <View><Text class="text-sm text-muted-foreground">{label}</Text>
      <ChoiceRows label={label} options={options(node.options)} multi={multi} selected={selected()} disabled={locked()}
        change={(values) => write(multi ? values.map((i) => opts[i]) : opts[values[0]])} /></View>;
  }
  if (node.type === "stepper" || node.type === "rating" || node.type === "slider") return <View class="gap-1">
    <View class="flex-row items-center gap-2">
      <Text class="flex-1 text-sm text-muted-foreground">{label}</Text>
      <Button variant="secondary" size="small" label="−" disabled={locked() || number(current()) <= min} onPress={() => write(Math.max(min, number(current()) - step))} />
      <Text class="text-foreground tabular-nums">{fieldValue(field, read(), t)}</Text>
      <Button variant="secondary" size="small" label="+" disabled={locked() || number(current()) >= max} onPress={() => write(Math.min(max, number(current()) + step))} />
    </View>
    <If when={node.type === "slider"}><Slider {...sliderLook()} min={min} max={max} step={step} accessibilityLabel={label} rangeStyle={{ backgroundColor: colors.text }}
      disabled={locked()} value={number(current())} onChange={({ value }) => write(value)} /></If>
  </View>;
  return <View class="gap-1"><Text class="text-sm text-muted-foreground">{label}</Text>
    <View class="flex-row gap-1 items-center">
      <If when={node.prefix}><Text class="text-muted-foreground">{text(node.prefix)}</Text></If>
      <Input {...inputLook({ style: { flex: 1 } })} readonly={locked()} keyboardType={node.type === "number" ? "decimal-pad" : "default"} placeholder={text(node.placeholder)}
        value={text(current())} onChange={({ value }) => write(value)} />
      <If when={node.unit ?? node.suffix}><Text class="text-muted-foreground">{text(node.unit ?? node.suffix)}</Text></If>
    </View>
  </View>;
}

function Card(props: { root: Data; store: DshStore; messageId: string }) {
  const { root, store, messageId } = props;
  const t: Translate = (en, zh) => store.settings().lang === "zh-CN" ? zh : en;
  const title = flat(root.title);
  const head = "[dsh-ui reply]" + (title ? ` ${title}` : "");
  const sent = signal(false);
  const latest = computed(() => {
    const items = store.transcript().items;
    return items.findLast((item) => item.role === "assistant" || item.role === "user");
  });
  const expired = () => !messageId || latest()?.id !== messageId || store.activeSessionId() !== store.transcript().sessionId;
  const locked = () => expired() || sent() || !!latest()?.streaming || store.transcript().running || store.sending() || store.syncing();
  function send(body: string) {
    if (locked() || !body) return;
    // A card is an ordinary message, never an action or an executable command.
    // Preserve an unrelated in-progress draft, including its quote.
    const draft = store.draft(), quote = store.quotedText();
    batch(() => {
      store.quotedText.set(null);
      try { if (store.submit(`${head}\n${body}`)) sent.set(true); }
      finally { store.quotedText.set(quote); store.draft.set(draft); }
    });
  }
  const reply = { t, locked, send };
  const initial: Data = Object.assign(Object.create(null), object(root.data));
  const edits = signal<Data>({});
  const formulas = Object.entries(object(root.calc)).slice(0, 24);
  const data = computed(() => {
    const next = { ...initial, ...edits() };
    for (const [key, formula] of formulas) {
      const result = calculate(text(formula), next);
      if (Number.isFinite(result)) next[key] = result;
      else delete next[key];
    }
    return next;
  });
  function value(raw: unknown): string {
    const expr = object(raw);
    if (typeof expr["="] !== "string") return text(raw);
    const n = calculate(expr["="], data());
    if (!Number.isFinite(n)) return "—";
    const digits = Math.min(6, Math.max(0, number(expr.digits)));
    return text(expr.prefix) + (expr.digits == null ? String(n) : n.toFixed(digits)) + text(expr.suffix);
  }
  function edit(key: string, next: unknown) { edits.update((old) => ({ ...old, [key]: next })); }
  let nextField = 0, count = 0;
  const fields = new Map<Data, Field>();
  // Keep the validated tree stable across editing: rebuilding a node while
  // dragging or composing text would discard its native focus and selection.
  const children = new Map<Data, Data[]>();
  let clipped = false;
  function prepare(node: Data, depth: number) {
    count++;
    if (controls.has(text(node.type))) {
      const key = text(node.bind).replace(/^data\./, "") || `_input${nextField++}`;
      if (!Object.hasOwn(initial, key)) initial[key] = node.value ?? node.min ?? (node.type === "toggle" ? false : "");
      fields.set(node, { node, key });
    }
    const sections = ["tabs", "accordion", "carousel", "timeline"].includes(text(node.type));
    const raw = sections ? list(node.items) : list(node.children);
    const nodes: Data[] = [];
    for (const child of raw) {
      if (depth >= 8 || count >= 80 || nodes.length >= 24) { clipped = true; break; }
      const childNode = sections ? { ...object(child), type: "stack" } : object(child);
      nodes.push(childNode);
      prepare(childNode, depth + 1);
    }
    children.set(node, nodes);
  }
  prepare(root, 1);
  let canReply = false;
  function render(node: Data, form?: Field[]): JSX.Element {
    const type = text(node.type);
    const nodes = children.get(node) ?? [];
    const items = list(node.items);
    const field = fields.get(node);
    if (field) {
      form?.push(field);
      return <FieldControl field={field} t={t} read={data} edit={edit} locked={form ? locked : () => false} />;
    }
    switch (type) {
      case "stack": case "row": case "grid": {
        const row = type !== "stack" && !terminal;
        const content = nodes.map((child) => render(child, form));
        return <View class={row ? "flex-row flex-wrap gap-3" : terminal ? "" : "gap-3"}>
          {row ? content.map((child) => <View style={{ flex: 1, minWidth: 116 }}>{child}</View>) : content}
        </View>;
      }
      case "form": {
        canReply = true;
        const inputs: Field[] = [];
        const content = nodes.map((child) => render(child, inputs));
        const body = () => inputs.filter((f) => flat(f.node.label)).map((f) => `${flat(f.node.label)}=${flat(fieldValue(f, data(), t)) || "—"}`).join("；");
        const missing = () => inputs.some((f) => {
          const v = data()[f.key];
          return !!f.node.required && (v == null || v === false || (typeof v === "string" && !v.trim()) || (Array.isArray(v) && !v.length));
        });
        return <View class="gap-2">{content}
          <Text class="text-xs text-muted-foreground">{body()}</Text>
          <Button label={flat(node.submitLabel) || t("Submit", "提交")}
            disabled={locked() || !body() || missing()} onPress={() => send(t("Submit: ", "提交：") + body())} />
        </View>;
      }
      case "collapsible": case "accordion": case "tabs": case "carousel": case "timeline": {
        const active = signal(type === "accordion" && !node.expanded ? -1 : 0);
        const sections = type === "collapsible" ? [node] : nodes;
        const content = sections.map((section) => type === "collapsible"
          ? nodes.map((child) => render(child, form)) : render(section, form));
        const name = (i: number) => text(sections[i].label) || String(i + 1);
        if (type === "tabs" || type === "carousel") return <View class="gap-2">
          <View class="flex-row flex-wrap gap-1">{sections.map((_, i) => (
            <Button size="small" variant="secondary" selected={active() === i} label={name(i)} onPress={() => active.set(i)} />
          ))}</View>
          {content.map((child, i) => <If when={active() === i}>{child}</If>)}
        </View>;
        if (type === "timeline") return <View class="gap-2">{content.map((child, i) => (
          <View class="gap-1"><Text class="font-medium text-foreground">{`●  ${name(i)}`}</Text>{child}</View>
        ))}</View>;
        if (type === "collapsible" && !node.expanded) active.set(-1);
        return <View class="gap-2">{content.map((child, i) => (
          <Collapsible open={active() === i} content={<View class="gap-2">{child}</View>}>
            <BaseButton expanded={active() === i} onPress={() => active.set(active() === i ? -1 : i)}
              style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <If when={!terminal} else={<Text class="text-muted-foreground">{active() === i ? "v" : ">"}</Text>}>
                <Icon name={active() === i ? "chevron-down" : "chevron"} size={14} tint={colors.muted} />
              </If>
              <Text class="font-medium text-foreground">{name(i)}</Text>
            </BaseButton>
          </Collapsible>
        ))}</View>;
      }
      case "text": case "callout":
        return <View class={type === "callout" ? "rounded-[12px] bg-muted p-3" : ""}>
          <MarkdownView selectable markdown={markdownForDisplay(value(node.text) ?? "", false, t("Incomplete link", "链接不完整"))} styles={{ root: { color: node.muted ? colors.muted : colors.text } }} />
        </View>;
      case "metric": return <View class="gap-1">
        <Text class="text-xs text-muted-foreground">{text(node.label)}</Text>
        <Text class="text-xl font-semibold text-foreground tabular-nums">{value(node.value)}</Text>
        <If when={node.caption}><Text class="text-xs text-muted-foreground">{value(node.caption)}</Text></If>
      </View>;
      case "compare": return <View class="gap-2">{items.slice(0, 4).map((it) => {
        const item = object(it);
        return <View class="rounded-[12px] bg-muted p-2"><Text class="font-semibold text-foreground">{`${text(item.title)}  ${text(item.badge)}`}</Text>
          <Rows rows={list(item.rows).slice(0, 8)} /></View>;
      })}</View>;
      case "steps": return <View class="gap-1">{items.slice(0, 12).map((it) => {
        const item = object(it);
        const mark = item.status === "done" ? "✓" : item.status === "current" ? "●" : item.status === "failed" ? "×" : "○";
        return <View><Text class="text-foreground">{`${mark}  ${text(item.label ?? item.title ?? it)}`}</Text>
          <If when={item.detail}><Text class="pl-4 text-xs text-muted-foreground">{text(item.detail)}</Text></If></View>;
      })}</View>;
      case "options": case "checklist": case "quiz":
        if (type === "options") canReply = true;
        return <Options node={node} reply={reply} />;
      case "confirm": {
        canReply = true;
        const label = (yes: boolean) => yes ? t("Confirm", "确认") : t("Cancel", "取消");
        const custom = (yes: boolean) => flat(yes ? node.confirmLabel : node.cancelLabel);
        return <View class="flex-row flex-wrap gap-2">{[false, true].map((yes) => (
          <Button label={custom(yes) || label(yes)} variant={yes ? "primary" : "secondary"} disabled={locked()}
            onPress={() => send(label(yes) + (custom(yes) && custom(yes) !== label(yes) ? t(": ", "：") + custom(yes) : ""))} />
        ))}</View>;
      }
      case "plot": case "chart": return <Chart node={node} value={value} data={data} />;
      case "timer": case "countdown": return <Timer node={node} value={value} t={t} />;
      case "list": return <Rows rows={items.slice(0, 50)} />;
      case "keyValue": return <Rows rows={(items.length ? items : Object.entries(object(node.items))).slice(0, 24)} />;
      case "table": return <Rows rows={[list(node.columns).map((col) => text(object(col).label ?? col)), ...list(node.rows).slice(0, 50)]} />;
      case "progress": return <View class="gap-1"><Text class="text-sm text-muted-foreground">{text(node.label)}</Text>
        <Meter value={number(value(node.value)) / (number(node.max, 1) || 1)} /></View>;
      case "codeBlock": return <View selectable><Text class="font-mono text-sm text-foreground">{text(node.code ?? node.text)}</Text></View>;
      case "badge": case "tag": return <Text class="rounded-[4px] bg-muted px-2 py-1 text-sm text-foreground">{value(node.text ?? node.label)}</Text>;
      case "divider": return <View class="h-px bg-muted" />;
      case "spacer": return <View class="h-2" />;
      default: return <Source value={node} />;
    }
  }
  const content = render(root);
  return <View testID="dsh-ui-card" class={terminal ? "px-2" : "rounded-[16px] bg-card p-4 gap-3"}>
    <If when={title}><Text class="font-semibold text-foreground">{title}</Text></If>
    {content}
    <If when={clipped}><Text class="text-xs text-muted-foreground">{t("Card truncated", "卡片已截断")}</Text></If>
    <If when={canReply && locked()}><Text class="text-xs text-muted-foreground">
      {sent() ? t("Submitted", "已提交") : expired() ? t("Expired", "已失效") : t("Wait for the reply to finish", "回复结束后可提交")}
    </Text></If>
  </View>;
}

export function DshUiCard(props: { block: () => unknown; store: DshStore }) {
  const entry = computed(() => {
    const raw = props.block();
    const message = props.store.transcript().items.find((item) => item.dshUiBlocks.some((b) => b === raw));
    const source = JSON.stringify(raw) ?? "";
    return { raw, source, messageId: message?.id ?? "" };
  });
  return <Each of={[entry()]} key={(e) => `${e.messageId}:${e.source}`}>
    {(row) => {
      const { raw, messageId, source } = row();
      if (!object(raw).type || new TextEncoder().encode(source).length > 16384) return <Source value={raw} />;
      return <Card root={object(raw)} store={props.store} messageId={messageId} />;
    }}
  </Each>;
}
