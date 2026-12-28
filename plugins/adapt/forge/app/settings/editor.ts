import { cleanup, Clipboard, computed, effect, lifecycle, platform, signal, untracked } from "nsh";
import { currentWindow } from "nsh/desktop";
import { translator } from "../../../../../client/app/pages/layout";
import type { DshStore } from "../../../../../client/shared/app-store";
import { watchDsh } from "../../../../../client/shared/dsh-stream";
import { parseHost, readHosts, saveHosts, type Forge, type HostSettings, type Readiness } from "./hosts";

interface ProviderFrame {
  providers: { forge: string; hosts: string[] }[];
}

export function hostEditor(store: DshStore, forge: Forge) {
  const t = translator(store);
  const github = forge === "github";
  const product = github ? "GitHub" : "GitLab";
  const cli = github ? "gh" : "glab";
  const noun = github ? "PR" : "MR";
  const example = forge + ".example.com";
  const info = signal<HostSettings | null>(null);
  const staged = signal<string[] | null>(null);
  const text = signal("");
  const problem = signal("");
  const loading = signal(true);
  const saving = signal(false);
  const failed = signal(false);
  const served = signal<string[]>([]);
  const statuses = signal(new Map<string, Readiness>());
  const streamFailed = signal(false);
  const saved = computed(() => info()?.hosts ?? []);
  const draft = computed(() => staged() ?? saved());
  const disabled = () => !info()?.writable || saving();
  const dirty = () => draft().join("\n") !== saved().join("\n");
  const automatic = computed(() => {
    const names = new Set([...saved(), ...draft()].map(host => host.toLowerCase()));
    return served().filter(host => !names.has(host.toLowerCase()));
  });
  let disposed = false;
  let generation = 0;
  let stop: (() => void) | undefined;
  cleanup(() => {
    disposed = true;
    stop?.();
  });

  function subscribe() {
    stop?.();
    streamFailed.set(false);
    stop = watchDsh<ProviderFrame>(store, "forgePanel/providerHosts", {}, frame => {
      served.set(frame.providers.find(item => item.forge === forge)?.hosts ?? []);
    }, () => streamFailed.set(true));
  }

  async function refresh() {
    loading.set(true);
    try {
      const view = await readHosts(store, forge);
      if (disposed) return;
      info.set(view);
    } catch {
      if (!disposed) info.set(null);
    } finally {
      if (!disposed) loading.set(false);
    }
  }
  void refresh();
  subscribe();

  // The host checks the accepted list, including CLI-discovered hosts. Staged additions stay local.
  function check(visibly: boolean) {
    if (!info()) return;
    const token = ++generation;
    const listed = [...saved(), ...automatic()];
    const known = statuses();
    const next = new Map<string, Readiness>();
    if (!visibly) {
      for (const host of listed) {
        const status = known.get(host);
        if (status) next.set(host, status);
      }
    }
    statuses.set(next);
    for (const host of listed) {
      void store.requestAsync<Readiness>("dsh/rpc", {
        method: "forgePanel/hostReadiness", args: { forge, host },
      }).catch((): Readiness => ({
        state: "unavailable", signIn: null,
        message: t("无法检查登录状态，请重试。", "Could not check sign-in. Try again."),
      })).then(status => {
        if (!disposed && generation === token) statuses.set(new Map(statuses()).set(host, status));
      });
    }
  }
  const listedKey = computed(() => [...saved(), ...automatic()].join("\n"));
  effect(() => {
    if (listedKey()) untracked(() => check(false));
  });
  const window = platform.desktop ? currentWindow() : null;
  let focused = true;
  effect(() => {
    const active = window ? window.state()?.focused : lifecycle() === "active";
    if (active && !focused) untracked(() => recheck(false));
    focused = !!active;
  });

  function stage(hosts: string[]) {
    staged.set(hosts);
    failed.set(false);
  }

  function add() {
    if (disabled() || !text().trim()) return;
    const host = parseHost(text());
    const other = github ? "GitLab" : "GitHub";
    if (!host) {
      problem.set(t("主机名格式不对，例如 " + example, "Enter a host name such as " + example));
    } else if (draft().some(name => name.toLowerCase() === host)) {
      problem.set(t(host + " 已在列表中", host + " is already in the list"));
    } else if (info()?.taken.includes(host)) {
      problem.set(t(host + " 已由 " + other + " 组件使用", "The " + other + " component already uses " + host));
    } else {
      stage([...draft(), host]);
      edit("");
    }
  }

  function edit(value: string) {
    text.set(value);
    problem.set("");
  }

  function remove(host: string) {
    if (!disabled() && draft().length > 1) stage(draft().filter(name => name !== host));
  }

  async function save() {
    const current = info();
    if (!current || disabled() || !dirty()) return;
    saving.set(true);
    failed.set(false);
    try {
      const accepted = await saveHosts(store, forge, current, draft());
      if (disposed) return;
      info.set(accepted);
      staged.set(null);
    } catch {
      // A conflict or a lost reply requires a fresh revision. Keep the draft for correction.
      if (disposed) return;
      await refresh();
      if (!disposed) failed.set(dirty());
    } finally {
      if (!disposed) saving.set(false);
    }
  }

  async function copy(command: string) {
    const result = await Clipboard.writeText(command).catch(() => "failed");
    if (disposed) return;
    if (result === "failed") store.showNotice(product, t("复制失败", "Copy failed"), "error");
    if (result === "written") store.showNotice(product, t("已复制命令", "Command copied"), "success");
  }

  function recheck(visibly = true) {
    if (streamFailed()) subscribe();
    check(visibly);
  }
  return {
    t, product, cli, noun, example, info, draft, saved, automatic, statuses, text, problem,
    loading, saving, failed, disabled, dirty, add, edit, remove, save, copy, refresh, recheck,
  };
}
