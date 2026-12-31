// The Windows preset provides pwsh only. Expose the official Bash tool and
// its instructions to sessions with a DSH execution host. The tool retains
// DSH's native approval, sandbox, cancellation and output handling.
"use strict";
module.exports = {
  name: "nsh-remote-bash",
  inject: ["tools", "shell", "systemPrompt", "shellEnv", "workingDirectory", "execHostPolicy"],
  apply(ctx, config) {
    const bash = require(config.path);
    const selected = scope => scope?.session && ctx.execHostPolicy.currentHost(scope.session).kind === "exec-host";
    const tools = {
      register(def) {
        const remote = {
          ...def,
          execute(args, exec) {
            if (!exec.host) throw new Error("Bash requires an active execution host.");
            return def.execute(args, exec);
          },
        };
        return ctx.tools.include({
          get(name, scope) {
            return name === def.name && (!scope || selected(scope)) ? remote : undefined;
          },
          getAll(scope) { return !scope || selected(scope) ? [remote] : []; },
        });
      },
    };
    const systemPrompt = {
      getSectionOrder: key => ctx.systemPrompt.getSectionOrder(key),
      section(section) {
        return ctx.systemPrompt.context({
          name: "nsh:remote-bash",
          order: ctx.systemPrompt.getContextOrder("WORKING_DIRECTORY") + 1,
          required: true,
          interpolate: false,
          text: ({ agent }) => selected(agent)
            ? "Use bash for commands in this remote workspace. PowerShell is local-only. " + section.text
            : "",
        });
      },
    };
    bash.apply(Object.create(ctx, { tools: { value: tools }, systemPrompt: { value: systemPrompt } }));
  },
};
