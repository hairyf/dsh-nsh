/* 1:1 adapted from omdsh-dev/dsh-supermesh src/client/ui/agent-preset/seat.tsx */
import { effect, signal, Text, View } from "nsh";
import { createQuery } from "nsh-query";
import { getApiSupermeshSessionRole } from "../../apis";
import { AgentIcon, GitForkIcon, Layers2Icon } from "../../components/icons";
import {
  DropdownButton,
  Icon,
  Menu,
  MenuAction,
  menuPopup,
  smColor,
  Tag,
} from "../../components/primitives";
import { keys } from "../../config/query-keys";
import { useTranslation } from "../../hooks/use-translation";
import { resolveSessionRole, type SessionRole, sessionRoleCopy } from "../session-role/role";
import {
  type AgentPresetRow,
  fallbackPreset,
  type InternalRolePreset,
  isInternalPreset,
  reconcileBlankSessionPreset,
  resolveSeatPresentation,
  selectablePresets,
} from "./presets";

const BUILT_IN_COPY = {
  standard: { name: "presetStandardName", description: "presetStandardDescription" },
  ptc: { name: "presetPtcName", description: "presetPtcDescription" },
  minimal: { name: "presetMinimalName", description: "presetMinimalDescription" },
  cordis: { name: "presetCordisName", description: "presetCordisDescription" },
} as const;

type PresetCopyKey =
  | "presetStandardName"
  | "presetStandardDescription"
  | "presetPtcName"
  | "presetPtcDescription"
  | "presetMinimalName"
  | "presetMinimalDescription"
  | "presetCordisName"
  | "presetCordisDescription";

function presetText(preset: AgentPresetRow, t: (key: PresetCopyKey) => string): { name: string; description?: string } {
  const copy: { name: PresetCopyKey; description: PresetCopyKey } | undefined =
    preset.name === undefined ? BUILT_IN_COPY[preset.id as keyof typeof BUILT_IN_COPY] : undefined;
  if (copy !== undefined)
    return { name: t(copy.name), description: t(copy.description) };
  return { name: preset.name ?? preset.id, ...(preset.description === undefined ? {} : { description: preset.description }) };
}

function RoleGlyph(props: { role: SessionRole }) {
  return (
    <If when={props.role === "orchestrator"} else={
      <If when={props.role === "manager"} else={<AgentIcon width={14} height={14} />}>
        <Layers2Icon width={14} height={14} />
      </If>
    }>
      <GitForkIcon width={14} height={14} />
    </If>
  );
}

export interface PresetSeatState {
  readonly options: readonly AgentPresetRow[];
  readonly current: string;
  readonly lockedPreset: InternalRolePreset | null;
  readonly busy: boolean;
  readonly error: string | null;
}

export interface PresetSeatHost {
  listPresets: () => Promise<{ ok: true; value: { presets: readonly AgentPresetRow[] } } | { ok: false; error: { message: string } }>;
  selectPreset: (sessionId: string, presetId: string) => Promise<{ ok: true; value: string } | { ok: false; error: { message: string } }>;
  getMainBlankSession: () => { id: string; blank?: boolean; preset?: string } | undefined;
  developerToolsEnabled: () => boolean;
}

export class PresetSeatController {
  readonly state = signal<PresetSeatState>({ options: [], current: "", lockedPreset: null, busy: false, error: null });
  private staged: string | undefined;
  private generation = 0;

  constructor(private readonly host: PresetSeatHost) {}

  async load(): Promise<void> {
    const generation = ++this.generation;
    const result = await this.host.listPresets();
    if (generation !== this.generation)
      return;
    if (!result.ok) {
      this.set({ error: result.error.message });
      return;
    }
    const options = selectablePresets(result.value.presets, this.host.developerToolsEnabled());
    if (this.staged !== undefined && !options.some(preset => preset.id === this.staged))
      this.staged = undefined;
    const actual = this.host.getMainBlankSession()?.preset;
    if (isInternalPreset(actual)) {
      this.staged = undefined;
      this.set({ options, current: actual, lockedPreset: actual, error: null });
      return;
    }
    this.set({ options, current: this.staged ?? actual ?? fallbackPreset(options), lockedPreset: null, error: null });
    this.reconcile();
  }

  select(id: string): void {
    const snap = this.state();
    if (snap.busy || isInternalPreset(this.host.getMainBlankSession()?.preset) || !snap.options.some(preset => preset.id === id))
      return;
    this.staged = id;
    this.set({ current: id, lockedPreset: null, error: null });
    void this.apply();
  }

  reconcile(): void {
    const snap = this.state();
    const session = this.host.getMainBlankSession();
    const actual = session?.preset;
    const decision = reconcileBlankSessionPreset({
      blank: Boolean(session?.blank),
      actual,
      options: snap.options,
      staged: this.staged,
      current: snap.current,
    });
    if (decision.kind === "locked") {
      this.staged = undefined;
      if (snap.lockedPreset !== decision.preset || snap.current !== decision.preset)
        this.set({ lockedPreset: decision.preset, current: decision.preset });
      return;
    }
    if (decision.kind === "apply") {
      if (snap.lockedPreset !== null) this.set({ lockedPreset: null });
      void this.apply();
      return;
    }
    if (decision.kind === "reconcile") {
      if (snap.lockedPreset !== null) this.set({ lockedPreset: null });
      this.select(decision.preset);
      return;
    }
    if (decision.kind === "sync") {
      this.set({ lockedPreset: null, current: decision.preset });
      return;
    }
    if (snap.lockedPreset !== null)
      this.set({ lockedPreset: null });
  }

  dismiss(): void {
    if (this.state().error !== null)
      this.set({ error: null });
  }

  private set(patch: Partial<PresetSeatState>): void {
    this.state.set({ ...this.state(), ...patch });
  }

  private async apply(): Promise<void> {
    const staged = this.staged;
    if (staged === undefined || this.state().busy)
      return;
    const session = this.host.getMainBlankSession();
    if (!session)
      return;
    const actual = session.preset;
    if (isInternalPreset(actual)) {
      this.staged = undefined;
      this.set({ lockedPreset: actual, current: actual });
      return;
    }
    if (actual === staged) {
      this.staged = undefined;
      return;
    }
    this.set({ busy: true, error: null });
    const result = await this.host.selectPreset(session.id, staged);
    if (result.ok) {
      this.staged = undefined;
      this.set({ busy: false, current: result.value });
      return;
    }
    this.staged = undefined;
    this.set({ busy: false, error: result.error.message, current: session.preset ?? fallbackPreset(this.state().options) });
  }
}

export function PresetSeat(props: {
  sessionId?: string;
  sessionPreset?: string;
  main?: boolean;
  state: PresetSeatState;
  onLoad: () => void;
  onSelect: (id: string) => void;
  onDismiss: () => void;
}) {
  const { t } = useTranslation();
  const main = () => props.main ?? true;

  const roles = createQuery(() => ({
    queryKey: keys.sessionRole,
    queryFn: () => getApiSupermeshSessionRole(),
    enabled: main() && props.sessionId !== undefined,
  }));

  effect(() => {
    if (main()) props.onLoad();
  });

  const sessionRole = () => resolveSessionRole(props.sessionId, roles.data?.sessions, props.sessionPreset);
  const presentation = () =>
    resolveSeatPresentation({
      sessionPreset: props.sessionPreset,
      lockedPreset: props.state.lockedPreset,
      sessionRole: sessionRole(),
      options: props.state.options,
      current: props.state.current,
    });

  return (
    <If when={main() && presentation().kind !== "hidden"}>
      <If when={presentation().kind === "readonly"} else={
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Menu
            margin={8}
            offset={4}
            {...menuPopup()}
            trigger={
              <DropdownButton
                size="small"
                variant="ghost"
                label={presetText((presentation() as { kind: "picker"; chosen: AgentPresetRow }).chosen, t).name}
                disabled={props.state.busy || props.state.options.length === 0}
                accessibilityLabel={props.state.error ?? t("presetHint")}
              />
            }
          >
            <Each of={[...props.state.options]} key={o => o.id}>
              {option => {
                const text = () => presetText(option(), t);
                return (
                  <MenuAction
                    label={text().name}
                    checked={props.state.current === option().id}
                    onSelect={() => props.onSelect(option().id)}
                  />
                );
              }}
            </Each>
          </Menu>
          <If when={props.state.error !== null}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              <Icon name="diagnostics" size={14} tint={smColor("red")} />
              <Text style={{ fontSize: 11, color: smColor("red") }}>
                {t("presetSwitchFailed", { reason: props.state.error! })}
              </Text>
            </View>
          </If>
        </View>
      }>
        {(() => {
          const role = () => (presentation() as { kind: "readonly"; role: SessionRole }).role;
          const copy = () => sessionRoleCopy(role());
          return (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 6, minHeight: 28 }} accessibilityLabel={t(copy().hintKey)}>
              <RoleGlyph role={role()} />
              <Tag tone={copy().tone}>{t(copy().labelKey)}</Tag>
            </View>
          );
        })()}
      </If>
    </If>
  );
}
