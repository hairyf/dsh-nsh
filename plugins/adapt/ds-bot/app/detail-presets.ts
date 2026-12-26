// ds-bot/src/client/agent-preset.js and code-mode-menu.js. Scope translation to the current device.
import { drawerCopy } from "./detail-copy";
import type { Translate } from "./contracts";
type Effective = { id: string; name: string; usable: boolean; problem?: string };
type Meta = { id: string; name: string; effective?: Effective | null; fallbackReason?: string };
export type Preset = { id: string; name?: string; description?: string; broken?: string | boolean };
export type Directory = { presets: Preset[]; dsBotDefault?: Meta };
type DirectoryArg = Directory | Preset[] | null | undefined;
export function engineOptions(translate: Translate) {
  const t = drawerCopy(translate),
    hostText = (value: string) => t(value);
  const PRESET_COPY = new Map([
    [
      "standard",
      {
        key: "Standard",
        name: "Standard mode",
        description:
          "Work with code, files, and information. Suitable for most tasks, with search, editing, terminal commands, and other tools available as needed.",
      },
    ],
    [
      "ptc",
      {
        key: "Ptc",
        name: "PTC mode",
        description:
          "Includes all Standard mode capabilities. Better suited to tasks that call tools in batches and then filter, organize, deduplicate, count, or summarize the results.",
      },
    ],
    [
      "minimal",
      {
        key: "Minimal",
        name: "Minimal mode",
        description:
          "The agent uses a terminal and image reading, with context compaction. Useful for testing and comparing its basic performance.",
      },
    ],
    [
      "cordis",
      {
        key: "Cordis",
        name: "Creator mode",
        description:
          "Customize DSH through conversation. Let the agent write plugins that add features or UI, or combine tools and prompts to create your own mode.",
      },
    ],
  ]);

  function displayOf(row: Preset) {
    // Named declarations own their copy, even if they replace a shipped preset id.
    const entry = row.name === undefined ? PRESET_COPY.get(row.id) : undefined;
    return {
      name: (entry ? t(entry.name) : undefined) ?? row.name ?? row.id,
      description: (entry ? t(entry.description) : undefined) ?? row.description,
    };
  }

  // The default choice: no explicit preset, so the host's own rule stands.
  const DEFAULT_PRESET = null;

  // Normalize the host's dsBotDefault metadata (optional for older hosts).
  function normalizeDefault(value?: Meta | null) {
    if (value === null || value === undefined || typeof value !== "object") return null;
    const id = typeof value.id === "string" && value.id !== "" ? value.id : "standard";
    const name = typeof value.name === "string" && value.name !== "" ? value.name : id;
    const raw = value.effective;
    let effective = null;
    if (
      raw !== null &&
      raw !== undefined &&
      typeof raw === "object" &&
      typeof raw.id === "string" &&
      raw.id !== ""
    ) {
      effective = {
        id: raw.id,
        name: typeof raw.name === "string" && raw.name !== "" ? raw.name : raw.id,
        usable: raw.usable === true,
        problem: typeof raw.problem === "string" && raw.problem !== "" ? raw.problem : undefined,
      };
    }
    const fallbackReason =
      typeof value.fallbackReason === "string" && value.fallbackReason !== ""
        ? value.fallbackReason
        : undefined;
    return { id, name, effective, fallbackReason };
  }

  function resolveDefaultArg(presets: DirectoryArg, dsBotDefault?: Meta | null) {
    if (dsBotDefault !== undefined) return normalizeDefault(dsBotDefault);
    if (
      presets !== null &&
      presets !== undefined &&
      !Array.isArray(presets) &&
      typeof presets === "object"
    ) {
      return normalizeDefault(presets.dsBotDefault);
    }
    return null;
  }

  function defaultLabelName(meta: Meta | null) {
    if (meta && (meta.id !== "standard" || meta.name !== "Standard")) return meta.name;
    return t("Standard");
  }

  function effectiveDisplayName(effective: Effective, list: Preset[]) {
    const entry = list.find((row) => row.id === effective.id);
    if (entry !== undefined) return displayOf(entry).name;
    if (effective.id === "standard" && effective.name === "Standard") return t("Standard");
    return effective.name;
  }

  const DEFAULT_PROBLEM_RE =
    /^The (?:default )?agent preset "(.+)" cannot (?:be used for a Bot|run): (.+?)\. (?:Choose a preset for the Bot in its settings|Pick another preset in the Bot's settings)\.$/;

  function cleanReason(text: string) {
    return hostText(text).replace(/[.。]+$/, "");
  }

  function defaultProblem(effective: Effective, list: Preset[]) {
    if (!effective.problem)
      return t("The default agent preset cannot be used for a Bot. Pick another one.");
    const match = DEFAULT_PROBLEM_RE.exec(effective.problem);
    if (match) {
      return t(
        "The default agent preset ({name}) cannot be used for a Bot ({reason}). Pick another one.",
        {
          name: effectiveDisplayName(effective, list),
          reason: cleanReason(match[2]),
        },
      );
    }
    return hostText(effective.problem);
  }

  // What the default is, by the host's dsBotDefault metadata (or the profile's
  // directory on older hosts): DS Bot's own Standard default, or the real fallback
  // when Standard cannot start. A directory that has not loaded yet promises neither.
  function defaultPreset(presets: DirectoryArg, dsBotDefault?: Meta | null) {
    if (presets === null || presets === undefined) {
      return { name: t("Default"), description: undefined, fallback: false, error: false };
    }
    const list = normalizePresets(presets);
    const meta = resolveDefaultArg(presets, dsBotDefault);
    const name = t("DS Bot default ({name})", { name: defaultLabelName(meta) });
    if (meta !== null) {
      const { effective, fallbackReason } = meta;
      if (effective !== null) {
        if (!effective.usable) {
          return {
            name,
            description: defaultProblem(effective, list),
            fallback: false,
            error: true,
          };
        }
        if (effective.id === meta.id) {
          return {
            name,
            description: t("The standard agent preset"),
            fallback: false,
            error: false,
          };
        }
        const effectiveName = effectiveDisplayName(effective, list);
        return {
          name,
          description: fallbackReason
            ? t("Using {name} because Standard is unavailable ({reason}).", {
                name: effectiveName,
                reason: cleanReason(fallbackReason),
              })
            : t("Using {name} because Standard is unavailable.", { name: effectiveName }),
          fallback: true,
          error: false,
        };
      }
      return {
        name,
        description: fallbackReason
          ? t("Standard is unavailable ({reason}); DeepSeek Harness will choose the preset.", {
              reason: cleanReason(fallbackReason),
            })
          : t("Standard is unavailable; DeepSeek Harness will choose the preset."),
        fallback: true,
        error: false,
      };
    }
    const standard = list.find((entry) => entry.id === "standard");
    if (standard !== undefined && standard.broken === undefined) {
      return { name, description: t("The standard agent preset"), fallback: false, error: false };
    }
    // Older hosts omit dsBotDefault, so the client cannot know whether DSH will
    // pick a usable fallback or reject it; keep the generic copy from dev.
    return {
      name: t("DSH default"),
      description: t("The default for new tasks in DeepSeek Harness."),
      fallback: false,
      error: false,
    };
  }

  // A preset the profile cannot start: the reason it gives, or none at all.
  const brokenReason = (value: unknown) => {
    if (value === undefined || value === null || value === false) return undefined;
    if (value === true) return "";
    return String(value);
  };

  // The host's answer: the preset directory of the profile DS Bot runs in.
  function normalizePresets(value: DirectoryArg) {
    const list = Array.isArray(value) ? value : Array.isArray(value?.presets) ? value.presets : [];
    return list
      .filter(
        (entry) =>
          entry !== null &&
          typeof entry === "object" &&
          typeof entry.id === "string" &&
          entry.id !== "",
      )
      .map((entry) => ({
        id: entry.id,
        name: typeof entry.name === "string" && entry.name !== "" ? entry.name : undefined,
        description:
          typeof entry.description === "string" && entry.description !== ""
            ? entry.description
            : undefined,
        broken: brokenReason(entry.broken),
      }));
  }

  // What a Bot shows for its saved preset: the preset's name, the default, or a
  // missing marker for one the profile no longer serves. A missing preset is never
  // swapped for another one on its own, and a directory that has not loaded yet says
  // nothing about it.
  function presetState(
    saved: string | undefined,
    presets: DirectoryArg,
    dsBotDefault?: Meta | null,
  ) {
    const id = typeof saved === "string" && saved !== "" ? saved : DEFAULT_PRESET;
    if (id === DEFAULT_PRESET) {
      const info = defaultPreset(presets, dsBotDefault);
      return {
        id: null,
        name: info.name,
        description: info.description,
        missing: false,
        broken: undefined,
        pending: false,
        error: info.error,
      };
    }
    if (presets === null || presets === undefined)
      return { id, name: id, missing: false, broken: undefined, pending: true, error: false };
    const found = normalizePresets(presets).find((entry) => entry.id === id);
    if (found === undefined)
      return {
        id,
        name: t("Missing preset"),
        missing: true,
        broken: undefined,
        pending: false,
        error: false,
      };
    return {
      id,
      ...displayOf(found),
      missing: false,
      broken: found.broken,
      pending: false,
      error: false,
    };
  }

  // The rows the picker shows: the default first, then every preset the profile
  // serves. A broken preset stays in the list, disabled, with its reason; a saved
  // preset the profile no longer serves stays visible as missing.
  function presetRows(
    saved: string | undefined,
    presets: DirectoryArg,
    dsBotDefault?: Meta | null,
  ) {
    const list = normalizePresets(presets);
    const state = presetState(
      saved,
      presets === null || presets === undefined ? null : list,
      dsBotDefault,
    );
    const fallback = defaultPreset(presets, dsBotDefault);
    const rows: {
      id: string | null;
      name: string;
      description?: string;
      broken?: string;
      disabled: boolean;
      missing: boolean;
      error: boolean;
    }[] = [
      {
        id: null,
        name: fallback.name,
        description: fallback.description,
        broken: undefined,
        disabled: false,
        missing: false,
        error: fallback.error,
      },
    ];
    for (const entry of list) {
      const broken = entry.broken !== undefined;
      const display = displayOf(entry);
      rows.push({
        ...entry,
        ...display,
        description: broken
          ? entry.broken !== ""
            ? hostText(entry.broken ?? "")
            : t("This preset cannot start.")
          : display.description,
        disabled: broken,
        missing: false,
        error: false,
      });
    }
    if (state.missing && state.id !== null)
      rows.push({
        id: state.id,
        name: t("Missing preset"),
        description: state.id,
        broken: undefined,
        disabled: true,
        missing: true,
        error: false,
      });
    return rows;
  }

  // What an update sends for the Agent preset: the chosen preset, or null to clear
  // the Bot's choice so the default standard rules stand again. Nothing is sent when
  // the choice did not change.
  function presetUpdate(id: string | null, saved?: string) {
    const next = typeof id === "string" && id !== "" ? id : DEFAULT_PRESET;
    const current = typeof saved === "string" && saved !== "" ? saved : DEFAULT_PRESET;
    return next === current ? undefined : next;
  }

  // What the Bot's Agent preset row says: a preset the profile no longer serves and
  // one it cannot start both say so, a directory that could not be read says so, and
  // a running Session keeps its own preset until the next conversation segment.
  function presetHint(
    bot: { agentPreset?: string },
    presets: DirectoryArg,
    error: string,
    dsBotDefault?: Meta | null,
  ) {
    if (error) return t("The preset list could not be loaded.");
    if (presets === null || presets === undefined) return t("Loading…");
    const state = presetState(bot.agentPreset, presets, dsBotDefault);
    if (state.missing) return t("This preset is not in the profile anymore. Pick another one.");
    if (state.broken !== undefined)
      return state.broken === ""
        ? t("This preset cannot start. Pick another one.")
        : t("This preset cannot start ({reason}). Pick another one.", {
            reason: hostText(state.broken),
          });
    if (state.id === null) return defaultPreset(presets, dsBotDefault).description;
    return t("Applies from the next conversation segment.");
  }
  const VALID_MODES = new Set(["off", "hybrid", "script", "code-only"]);

  const CODE_MODE_OPTIONS = Object.freeze([
    Object.freeze({
      id: null,
      label: "Default",
      desc: "Follow the profile setting (off unless enabled).",
    }),
    Object.freeze({ id: "off", label: "Off", desc: "Call each tool directly." }),
    Object.freeze({
      id: "hybrid",
      label: "Hybrid",
      desc: "Direct tools plus run_code; MCP tools run inside scripts.",
    }),
    Object.freeze({
      id: "script",
      label: "Script",
      desc: "Orchestrate tools via run_code; interactive tools stay direct.",
    }),
    Object.freeze({
      id: "code-only",
      label: "Code only",
      desc: "Run all visible tools inside run_code.",
    }),
  ]);

  const normalizeCodeMode = (value?: string) => (value && VALID_MODES.has(value) ? value : null);

  const optionOf = (value?: string) => {
    const id = normalizeCodeMode(value);
    return CODE_MODE_OPTIONS.find((entry) => entry.id === id) ?? CODE_MODE_OPTIONS[0];
  };

  function codeModeHint(value?: string) {
    return t(optionOf(value).desc);
  }
  return {
    presetState,
    presetRows,
    presetUpdate,
    presetHint,
    codeModeHint,
    code: CODE_MODE_OPTIONS.map((row) => ({
      value: row.id ?? "",
      title: t(row.label),
      hint: t(row.desc),
    })),
  };
}
