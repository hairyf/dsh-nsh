import { cleanup, computed, signal, Text, View } from "nsh";
import { Button as NativeButton, Checkbox, Switch } from "nsh/base";
import {
  Badge,
  Button,
  CheckboxMark,
  checkboxLook,
  Icon,
  iconButtonGlyph,
  plainRow,
  Segmented,
  Spinner,
  switchLook,
  toastText,
  toastTitle,
} from "../../../../client/components/gallery-ui";
import { PathLabel } from "../../../../client/components/native/path-label";
import type {
  McpDraft,
  McpField,
  McpImport,
  McpImportResult,
  McpServer,
  McpSource,
  McpStatus,
} from "../../../../client/shared/contracts/management";
import { mcpDraft, createMcpManager, type McpManager } from "../shared/manager";
import type { SlotProps } from "@dsh-nsh/extensions";
import { Tool } from "../../../../client/app/features/sessions/controls";
import {
  createFilePicker,
  FilePickerDialog,
  storePickerSource,
} from "../../../../client/app/ui/file-picker";
import { showAppNotice } from "../../../../client/app/ui/notice-toast";
import {
  Actions,
  Field,
  Note,
  type PageProps,
  Preference,
  Remove,
  translator,
} from "../../../../client/app/pages/layout";
import {
  LibraryCard,
  libraryCardButton,
  LibraryDialog,
  LibraryIcon,
  LibrarySection,
} from "../../../../client/app/pages/library-layout";

type ConnectorProps = { store: SlotProps["store"]; library: NonNullable<SlotProps["library"]> };
type DialogProps = Pick<PageProps, "store"> & { close: () => void };

function serverNameKey(name: string) {
  return name.trim().toLowerCase().replaceAll("-", "_");
}

function LocalCommands(p: DialogProps & { commands: string[]; confirm: () => void }) {
  const t = translator(p.store);
  const acknowledged = signal(false);
  const label = t(
    "我了解命令会以我的权限运行",
    "I understand these commands run with my permissions",
  );
  return (
    <LibraryDialog
      id="mcp-local-commands"
      title={t("运行本地命令？", "Run local commands?")}
      close={p.close}
      footer={
        <Actions end>
          <Button
            testID="mcp-local-cancel"
            variant="ghost"
            label={t("取消", "Cancel")}
            onPress={p.close}
          />
          <Button
            testID="mcp-local-confirm"
            label={t("确认运行", "Run commands")}
            disabled={!acknowledged()}
            onPress={p.confirm}
          />
        </Actions>
      }
    >
      <Note
        text={t(
          "DSH 将在沙箱外以你的用户权限运行以下命令。",
          "DSH runs the following commands outside the sandbox with your user permissions.",
        )}
      />
      <Each of={p.commands}>{(command) => <Text style={toastTitle()}>{command()}</Text>}</Each>
      <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
        <Checkbox
          testID="mcp-local-acknowledge"
          accessibilityLabel={label}
          checked={acknowledged()}
          {...checkboxLook()}
          indicator={<CheckboxMark mark={acknowledged() ? "check" : null} />}
          onChange={({ checked }) => acknowledged.set(checked)}
        />
        <Text style={{ ...toastText(), flex: 1 }}>{label}</Text>
      </View>
    </LibraryDialog>
  );
}

export function ConnectorsContent(p: SlotProps) {
  const { Slot, library } = p;
  if (!library) return null;
  const scope = () => JSON.stringify([p.store.deviceScope(), p.store.runtime().profile]);
  return (
    <Each of={[scope()]} key={(key) => key}>
      {() => (
        <>
          <ConnectorsPage library={library} store={p.store} />
          <Slot name="connectors.custom" store={p.store} />
        </>
      )}
    </Each>
  );
}

function ConnectorsPage(p: ConnectorProps) {
  const { Sections: LibrarySections, single, narrow, install } = p.library;
  const s = p.store,
    m = createMcpManager(s),
    t = translator(s);
  const panel = signal<"add" | "import" | McpServer | null>(null);
  const enabling = signal<{ id: string; revision: string; command: string } | null>(null);
  const close = () => panel.set(null);
  const selected = () => {
    const current = panel();
    return current && typeof current === "object" ? current : undefined;
  };
  const refresh = () => void m.refresh();
  const importing = t("导入 MCP 服务器", "Import MCP servers");
  const adding = t("添加 MCP 服务器", "Add MCP server");
  const actions = (
    <Actions end>
      <Button
        testID="mcp-import"
        variant="secondary"
        label={narrow() ? t("导入", "Import") : importing}
        accessibilityLabel={importing}
        onPress={() => panel.set("import")}
      />
      <Button
        testID="mcp-add"
        icon="plus"
        label={narrow() ? t("添加", "Add") : adding}
        accessibilityLabel={adding}
        onPress={() => panel.set("add")}
      />
    </Actions>
  );
  const unlisted = computed(() =>
    m.status().filter((row) => !m.servers().some((server) => server.name === row.name)),
  );
  function renderServer(server: () => McpServer) {
    const status = () => m.status().find((item) => item.name === server().name)?.status;
    const enabled = () => server().state !== "off";
    const working = () => m.busy("mcp:" + server().id);
    const toggle = (checked: boolean) => {
      const revision = m.revision();
      if (revision === null) return;
      const { id, raw } = server();
      if (checked && raw?.transport === "stdio" && raw.command) {
        enabling.set({ id, revision, command: [raw.command, ...(raw.args ?? [])].join(" ") });
      } else void m.toggleServer(id, checked, revision);
    };
    return (
      <LibraryCard id={"mcp-card-" + server().id}>
        <NativeButton
          testID={"mcp-server-" + server().id}
          accessibilityLabel={server().name}
          onPress={() => panel.set(server())}
          {...libraryCardButton()}
          hoverStyle={{}}
        >
          <LibraryIcon>
            <Icon
              name={server().raw?.transport === "stdio" ? "terminal" : "link"}
              size={19}
              tint={iconButtonGlyph({ on: true }).tint}
            />
          </LibraryIcon>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            <Text style={{ ...toastTitle(), numberOfLines: 1 }}>{server().name}</Text>
            <Text style={{ ...toastText(), numberOfLines: 1 }}>
              {[
                server().raw?.transport,
                server().inherited && t("继承", "Inherited"),
                server().error || status()?.state || server().state,
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          </View>
        </NativeButton>
        <Switch
          testID={"mcp-enabled-" + server().id}
          accessibilityLabel={t("启用 ", "Enable ") + server().name}
          checked={enabled()}
          {...switchLook(enabled)}
          disabled={working() || !!m.loading()}
          onChange={({ checked }) => toggle(checked)}
        />
      </LibraryCard>
    );
  }
  return (
    <>
      <LibrarySections
        page="connectors"
        store={s}
        narrow={narrow()}
        single={single()}
        actions={actions}
        install={install}
      />
      <LibrarySection
        id="mcp-custom"
        title={t("自定义 MCP 服务器", "Custom MCP servers")}
        t={t}
        actions={
          <Tool
            name="reload"
            testID="mcp-refresh"
            label={t("刷新", "Refresh")}
            disabled={!!m.loading()}
            onPress={refresh}
          />
        }
        single={single()}
        items={m.servers()}
        itemKey={(item) => item.id}
        render={renderServer}
        footer={
          <If when={!m.servers().length}>
            <View style={{ paddingHorizontal: 10 }}>
              <If
                when={m.loading()}
                else={
                  <Note
                    error={!!m.error()}
                    text={m.error() || t("还没有自定义服务器。", "No custom servers yet.")}
                  />
                }
              >
                <Spinner {...iconButtonGlyph()} />
              </If>
            </View>
          </If>
        }
      />
      <If when={unlisted().length}>
        <LibrarySection
          id="mcp-runtime"
          title={t("运行状态", "Runtime status")}
          t={t}
          single={single()}
          items={unlisted()}
          itemKey={(item) => item.name}
          render={(item) => (
            <View style={{ paddingHorizontal: 10, gap: 4 }}>
              <Text style={toastTitle()}>{item().name}</Text>
              <RuntimeStatus manager={m} store={s} item={item()} />
            </View>
          )}
        />
      </If>
      <If when={panel() === "import"}>
        <ImportDialog manager={m} store={s} close={close} />
      </If>
      <If when={panel() === "add" || !!selected()}>
        <McpForm library={p.library} manager={m} store={s} close={close} initial={selected()} />
      </If>
      <If when={enabling()}>
        <LocalCommands
          store={s}
          commands={[enabling()!.command]}
          close={() => enabling.set(null)}
          confirm={() => {
            const { id, revision } = enabling()!;
            enabling.set(null);
            void m.toggleServer(id, true, revision);
          }}
        />
      </If>
    </>
  );
}

function RuntimeStatus(p: Pick<PageProps, "store"> & { item: McpStatus; manager: McpManager }) {
  const t = translator(p.store),
    m = p.manager;
  const status = () => p.item.status;
  return (
    <>
      <Note
        text={[status().state, status().reason, status().lastError].filter(Boolean).join(" · ")}
      />
      <If when={p.item.configured}>
        <Actions>
          <Button
            variant="secondary"
            busy={m.busy("mcp-restart:" + p.item.name)}
            label={t("重启", "Restart")}
            onPress={() => void m.restartServer(p.item.name)}
          />
        </Actions>
      </If>
    </>
  );
}

function ConnectionTest(p: Pick<PageProps, "store"> & { name: string; disabled: boolean }) {
  const t = translator(p.store);
  const running = signal(false);
  const result = signal<{ message: string; error: boolean } | null>(null);
  let mounted = true;
  cleanup(() => {
    mounted = false;
  });
  async function probe() {
    if (running() || p.disabled) return;
    running.set(true);
    result.set(null);
    try {
      const response = await p.store.requestAsync<
        { ok: true; toolNames: string[] } | { ok: false; message: string }
      >("mcp/probe", { name: p.name });
      if (!mounted) return;
      if (!response.ok) throw Error(response.message);
      const count = response.toolNames.length;
      result.set({
        message: t(
          "连接成功，共 " + count + " 个工具",
          "Connected, " + count + (count === 1 ? " tool" : " tools"),
        ),
        error: false,
      });
    } catch (error) {
      if (mounted)
        result.set({
          message: error instanceof Error ? error.message : String(error),
          error: true,
        });
    } finally {
      if (mounted) running.set(false);
    }
  }
  return (
    <>
      <Actions>
        <Button
          testID="mcp-probe"
          variant="secondary"
          label={t("测试连接", "Test connection")}
          disabled={p.disabled}
          busy={running()}
          onPress={() => void probe()}
        />
      </Actions>
      <If when={result() && !p.disabled}>
        <Note text={result()!.message} error={result()!.error} />
      </If>
    </>
  );
}

function McpForm(
  p: DialogProps & Pick<ConnectorProps, "library"> & { manager: McpManager; initial?: McpServer },
) {
  const t = translator(p.store),
    m = p.manager,
    initial = p.initial;
  const originalRevision = m.revision();
  const revision = () => (initial ? originalRevision : m.revision());
  const { ItemExtras: LibraryItemExtras } = p.library;
  const original = mcpDraft(initial);
  const draft = signal(original);
  const confirming = signal(false);
  const patch = (fields: Partial<McpDraft>) => draft.update((old) => ({ ...old, ...fields }));
  const stdio = () => draft().transport === "stdio";
  const picker = createFilePicker(t);
  cleanup(() => picker.cancel());
  const selectCwd = async () => {
    const [cwd] = await picker
      .pick({
        ...storePickerSource(p.store, draft().cwd, stdio),
        mode: "directory",
        title: t("选择工作目录", "Choose working directory"),
      })
      .catch(() => {
        showAppNotice(
          t("无法选择目录，请检查访问权限。", "Cannot choose a folder. Check access permissions."),
          "",
          "error",
        );
        return [];
      });
    if (cwd && stdio()) patch({ cwd });
  };
  const duplicate = () =>
    m
      .servers()
      .some(
        (row) => row.id !== initial?.id && serverNameKey(row.name) === serverNameKey(draft().name),
      );
  const save = async () => {
    const version = revision();
    if (version === null || m.loading() || duplicate()) return;
    if (await m.saveServer({ ...draft(), name: draft().name.trim() }, version, initial?.id))
      p.close();
  };
  const fields = () => (stdio() ? draft().env : draft().headers);
  const setFields = (rows: McpField[]) => patch(stdio() ? { env: rows } : { headers: rows });
  const setRow = (i: number, changes: Partial<McpField>) =>
    setFields(fields().map((field, index) => (i === index ? { ...field, ...changes } : field)));
  const editable = !initial || !!initial.raw;
  const runtime = () => m.status().filter((row) => row.name === initial?.name);
  const busy = () => m.busy("mcp/save") || !!(initial && m.busy("mcp:" + initial.id));
  const valid = () =>
    revision() !== null &&
    !m.loading() &&
    !busy() &&
    !duplicate() &&
    !!draft().name.trim() &&
    !!(stdio() ? draft().command : draft().url).trim();
  const remove = async () => {
    const version = revision();
    if (!initial || busy() || version === null) return;
    if (await m.deleteServer(initial.id, version)) p.close();
  };
  return (
    <LibraryDialog
      id="mcp-dialog"
      title={initial?.name ?? t("添加 MCP 服务器", "Add MCP server")}
      close={p.close}
      busy={busy()}
      footer={
        <Actions end>
          <Button
            testID="mcp-cancel"
            variant="ghost"
            label={t("取消", "Cancel")}
            disabled={busy()}
            onPress={p.close}
          />
          <If when={editable}>
            <Button
              testID="mcp-save"
              label={t("保存", "Save")}
              busy={m.busy("mcp/save")}
              disabled={!valid()}
              onPress={() =>
                stdio() && initial?.state !== "off" ? confirming.set(true) : void save()
              }
            />
          </If>
        </Actions>
      }
    >
      <If when={initial?.error}>
        <Note text={initial!.error!} error />
      </If>
      <Each of={runtime()} key={(row) => row.name}>
        {(row) => <RuntimeStatus manager={m} store={p.store} item={row()} />}
      </Each>
      <If when={initial?.raw?.oauth && initial.state === "on"}>
        <LibraryItemExtras store={p.store} page="connectors" itemKey={"mcp:" + initial!.name} />
      </If>
      <If when={initial?.state === "on"}>
        <ConnectionTest
          store={p.store}
          name={initial!.name}
          disabled={busy() || JSON.stringify(draft()) !== JSON.stringify(original)}
        />
      </If>
      <If when={revision() === null}>
        <Note
          text={
            m.error() ||
            t(
              "可以先填写，连接到 DSH 并刷新配置后即可保存。",
              "Fill in the form now. Connect to DSH and refresh settings to save.",
            )
          }
        />
        <Button
          testID="mcp-dialog-refresh"
          label={t("刷新", "Refresh")}
          icon="reload"
          variant="secondary"
          busy={!!m.loading()}
          onPress={() => void m.refresh()}
        />
      </If>
      <If when={editable}>
        <Field
          testID="mcp-name"
          label={t("名称", "Name")}
          value={draft().name}
          change={(name) => patch({ name })}
        />
        <If when={duplicate()}>
          <Note error text={t("名称已存在，请选择其他名称。", "Choose a unique server name.")} />
        </If>
        <Segmented
          fill
          options={[
            { value: "streamable-http", label: "Streamable HTTP" },
            { value: "stdio", label: "stdio" },
          ]}
          value={draft().transport}
          onChange={(v) => patch({ transport: v === "stdio" ? "stdio" : "streamable-http" })}
        />
        <If
          when={stdio()}
          else={
            <View style={{ gap: 8 }}>
              <Field
                testID="mcp-url"
                label="URL"
                value={draft().url}
                change={(url) => patch({ url })}
              />
              <Segmented
                fill
                options={[
                  { value: "none", label: t("无认证", "None") },
                  { value: "token", label: "Token" },
                  { value: "oauth", label: "OAuth" },
                ]}
                value={draft().auth}
                onChange={(v) => patch({ auth: v === "token" || v === "oauth" ? v : "none" })}
              />
              <If when={draft().auth === "token"}>
                <Field
                  label="Token"
                  secret
                  hint={draft().tokenRef ? t("留空保留原值", "Leave blank to keep") : undefined}
                  value={draft().token}
                  change={(token) => patch({ token })}
                />
              </If>
              <If when={draft().auth === "oauth"}>
                <Field
                  label="Client ID"
                  value={draft().clientId}
                  change={(clientId) => patch({ clientId })}
                />
                <Field label="Scope" value={draft().scope} change={(scope) => patch({ scope })} />
              </If>
            </View>
          }
        >
          <Field
            label={t("命令", "Command")}
            value={draft().command}
            change={(command) => patch({ command })}
          />
          <Field
            label={t("参数，每行一项", "Arguments, one per line")}
            multiline
            value={draft().args.join("\n")}
            change={(v) => patch({ args: v ? v.split(/\r?\n/) : [] })}
          />
          <Note text={t("工作目录", "Working directory")} />
          <If when={draft().cwd}>
            <PathLabel path={draft().cwd} zh={p.store.settings().lang === "zh-CN"} />
          </If>
          <Actions>
            <Button
              testID="mcp-cwd-choose"
              variant="secondary"
              icon="folder-open"
              label={t("选择目录", "Choose folder")}
              onPress={() => void selectCwd()}
            />
            <If when={draft().cwd}>
              <Button
                testID="mcp-cwd-clear"
                variant="ghost"
                label={t("清除", "Clear")}
                onPress={() => patch({ cwd: "" })}
              />
            </If>
          </Actions>
          <FilePickerDialog picker={picker} />
        </If>
        <Note text={stdio() ? t("环境变量", "Environment") : t("请求头", "Headers")} />
        <Each of={fields()} key="index">
          {(field, i) => (
            <View style={{ gap: 6 }}>
              <Field
                hint={t("键", "Key")}
                value={field().key}
                change={(key) => setRow(i(), { key })}
              />
              <Field
                secret={field().secret}
                hint={field().ref ? t("留空保留原值", "Leave blank to keep") : t("值", "Value")}
                value={field().value}
                change={(value) => setRow(i(), { value })}
              />
              <Preference
                label={t("作为密钥存储", "Store as secret")}
                value={field().secret}
                change={(secret) => setRow(i(), { secret, ref: secret ? field().ref : undefined })}
              />
              <Button
                variant="ghost"
                label={t("移除此项", "Remove field")}
                onPress={() => setFields(fields().filter((_, index) => index !== i()))}
              />
            </View>
          )}
        </Each>
        <Button
          variant="secondary"
          icon="plus"
          label={
            stdio() ? t("添加环境变量", "Add environment variable") : t("添加请求头", "Add header")
          }
          onPress={() => setFields([...fields(), { key: "", value: "", secret: false }])}
        />
      </If>
      <If when={initial && !initial.inherited}>
        <Remove store={p.store} remove={() => void remove()} />
      </If>
      <If when={confirming()}>
        <LocalCommands
          store={p.store}
          commands={[[draft().command, ...draft().args].join(" ")]}
          close={() => confirming.set(false)}
          confirm={() => {
            confirming.set(false);
            void save();
          }}
        />
      </If>
    </LibraryDialog>
  );
}

const sourceNames: Record<string, string> = {
  codex: "Codex",
  "claude-code": "Claude Code",
  "kimi-code": "Kimi Code",
  zcode: "ZCode",
  antigravity: "Antigravity",
};

function ImportPath(p: { icon: "file" | "folder" | "terminal"; path: string; zh: boolean }) {
  return (
    <View style={{ flexDirection: "row", gap: 8, alignItems: "center", minWidth: 0 }}>
      <Icon name={p.icon} {...iconButtonGlyph()} />
      <PathLabel path={p.path} zh={p.zh} />
    </View>
  );
}

// DSH joins the command and arguments into a single string. Only shorten a
// standalone path here and keep the full command in the confirmation dialog.
function ImportCommand(p: { command: string; zh: boolean }) {
  const path = () =>
    /^(?:[a-z]:[\\/]|\\\\|\.{0,2}\/)/i.test(p.command) &&
    (!/\s/.test(p.command) || /\.(?:exe|cmd|bat|com)$/i.test(p.command));
  return (
    <If when={path()} else={<Note text={p.command} />}>
      <ImportPath icon="terminal" path={p.command} zh={p.zh} />
    </If>
  );
}

function ImportDialog(p: DialogProps & { manager: McpManager }) {
  const t = translator(p.store),
    m = p.manager;
  const zh = () => p.store.settings().lang === "zh-CN";
  const sources = signal<McpSource[]>([]);
  const active = signal("");
  const confirming = signal(false);
  const picked = signal<McpImport[]>([]);
  const commands = () => picked().flatMap((item) => (item.command ? [item.command] : []));
  const results = signal<McpImportResult[]>([]);
  const error = signal("");
  const scanned = signal(false);
  const scanning = () => m.busy("mcp:scan");
  const submitting = () => m.busy("mcp:import");
  const checked = (item: McpImport) => picked().some((row) => row.id === item.id);
  const choose = (item: McpImport, on: boolean) => {
    const other = picked().filter((row) => serverNameKey(row.name) !== serverNameKey(item.name));
    picked.set(on ? [...other, item] : other);
  };
  const visible = () =>
    sources().filter((source) =>
      results().length
        ? source.servers?.some((item) => results().some((result) => result.id === item.id))
        : source.kind === active(),
    );
  const missing = (source: McpSource) => {
    if (source.state === "missing") return t("未找到配置文件。", "Configuration file not found.");
    if (source.reason === "access")
      return t("无法读取配置文件。", "Cannot read the configuration file.");
    if (source.reason === "syntax")
      return t("无法解析配置文件。", "Cannot parse the configuration file.");
    return source.reason || t("没有 MCP 服务器。", "No MCP servers found.");
  };
  let mounted = true;
  cleanup(() => {
    mounted = false;
  });
  async function scan() {
    if (!mounted || submitting()) return;
    error.set("");
    results.set([]);
    picked.set([]);
    const response = await m.scanImports().catch(() => null);
    if (!mounted) return;
    scanned.set(true);
    sources.set(response ?? []);
    active.set(
      response?.find((source) => source.servers?.length)?.kind ?? response?.[0]?.kind ?? "",
    );
    const defaults = new Map<string, McpImport>();
    for (const item of response?.flatMap((source) => source.servers ?? []) ?? []) {
      const key = serverNameKey(item.name);
      if (!item.blocked && !item.project && !item.disabled && !defaults.has(key))
        defaults.set(key, item);
    }
    picked.set([...defaults.values()]);
    if (!response) error.set(t("扫描失败，请重试。", "Could not scan for servers. Try again."));
  }
  queueMicrotask(() => void scan());
  const submit = async () => {
    if (!picked().length || submitting()) return;
    error.set("");
    const selected = sources()
      .flatMap((source) => source.servers ?? [])
      .filter(checked);
    const response = await m.importServers(selected).catch(() => null);
    if (!mounted) return;
    if (!response?.length) {
      error.set(t("导入失败，请重试。", "Could not import servers. Try again."));
      return;
    }
    results.set(response);
    picked.set([]);
  };
  const resultLabel = (status: McpImportResult["status"]) =>
    ({
      imported: t("已导入", "Imported"),
      skipped: t("已跳过", "Skipped"),
      failed: t("失败", "Failed"),
    })[status];
  return (
    <LibraryDialog
      id="mcp-dialog"
      title={t("导入 MCP 服务器", "Import MCP servers")}
      close={p.close}
      busy={submitting()}
      footer={
        <Actions end>
          <Button
            testID="mcp-cancel"
            variant="ghost"
            label={t("关闭", "Close")}
            disabled={submitting()}
            onPress={p.close}
          />
          <Button
            testID="mcp-rescan"
            variant="secondary"
            icon="reload"
            label={t("重新扫描", "Scan again")}
            busy={scanning()}
            disabled={submitting()}
            onPress={() => void scan()}
          />
          <If when={!results().length}>
            <Button
              testID="mcp-import-selected"
              label={t("导入选中项", "Import selected") + " (" + picked().length + ")"}
              disabled={!picked().length || scanning()}
              busy={submitting()}
              onPress={() => (commands().length ? confirming.set(true) : void submit())}
            />
          </If>
        </Actions>
      }
    >
      <If when={error()}>
        <Note error text={error()} />
      </If>
      <If
        when={scanning() || !scanned()}
        else={
          <>
            <If when={!sources().length && !error()}>
              <Note text={t("未找到可导入的 MCP 服务器。", "No MCP servers found.")} />
            </If>
            <If when={sources().length > 1 && !results().length}>
              <Actions>
                <Each of={sources()} key={(source) => source.kind}>
                  {(source) => (
                    <Button
                      testID={"mcp-source-" + source().kind}
                      size="small"
                      variant="ghost"
                      selected={active() === source().kind}
                      label={sourceNames[source().kind] || source().kind}
                      onPress={() => active.set(source().kind)}
                    />
                  )}
                </Each>
              </Actions>
            </If>
            <Each of={visible()} key={(source) => source.kind}>
              {(source) => (
                <View style={{ gap: 12, paddingBottom: 4 }}>
                  <If when={sources().length === 1 || results().length}>
                    <Text style={toastTitle()}>{sourceNames[source().kind] || source().kind}</Text>
                  </If>
                  <If when={source().path}>
                    <ImportPath icon="file" path={source().path} zh={zh()} />
                  </If>
                  <If when={source().reason || !source().servers?.length}>
                    <View style={{ ...plainRow(), paddingVertical: 14 }}>
                      <Note text={missing(source())} />
                    </View>
                  </If>
                  <Each
                    of={(source().servers ?? []).filter(
                      (item) =>
                        !results().length || results().some((result) => result.id === item.id),
                    )}
                    key={(item) => item.id}
                  >
                    {(item) => (
                      <View
                        style={{
                          ...plainRow(),
                          alignItems: "flex-start",
                          paddingTop: 14,
                          paddingBottom: 2,
                          gap: 10,
                        }}
                      >
                        <If when={!results().length}>
                          <Checkbox
                            testID={"mcp-pick-" + item().id}
                            accessibilityLabel={item().name}
                            checked={checked(item())}
                            disabled={!!item().blocked || submitting()}
                            {...checkboxLook({ disabled: () => !!item().blocked || submitting() })}
                            indicator={<CheckboxMark mark={checked(item()) ? "check" : null} />}
                            onChange={({ checked }) => choose(item(), checked)}
                          />
                        </If>
                        <View style={{ flex: 1, minWidth: 0, gap: 8 }}>
                          <Actions>
                            <Text style={{ ...toastTitle(), maxWidth: "100%" }}>{item().name}</Text>
                            <If when={item().disabled}>
                              <Badge label={t("已禁用", "Disabled")} />
                            </If>
                          </Actions>
                          <If when={item().project}>
                            <ImportPath icon="folder" path={item().project!} zh={zh()} />
                          </If>
                          <If when={item().command}>
                            <ImportCommand command={item().command!} zh={zh()} />
                          </If>
                          <If when={item().blocked}>
                            <Note
                              text={
                                item().blocked!.kind === "directory"
                                  ? t("项目目录不可用。", "The project folder is unavailable.")
                                  : item().blocked!.detail || item().blocked!.kind
                              }
                            />
                          </If>
                          <Each of={results().filter((result) => result.id === item().id)}>
                            {(result) => (
                              <Note
                                error={result().status === "failed"}
                                text={[resultLabel(result().status), result().message]
                                  .filter(Boolean)
                                  .join(" · ")}
                              />
                            )}
                          </Each>
                        </View>
                      </View>
                    )}
                  </Each>
                </View>
              )}
            </Each>
          </>
        }
      >
        <Note text={t("正在扫描…", "Scanning…")} />
      </If>
      <If when={confirming()}>
        <LocalCommands
          store={p.store}
          commands={commands()}
          close={() => confirming.set(false)}
          confirm={() => {
            confirming.set(false);
            void submit();
          }}
        />
      </If>
    </LibraryDialog>
  );
}
