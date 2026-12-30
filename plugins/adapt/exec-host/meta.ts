import type { PluginMeta } from "../../../client/inject/types";

export const execHostMeta: PluginMeta = {
  id: "exec-host",
  packageName: "@deepseek-ai/dsh-client-ui-exec-host",
  hostProvided: true,
  title: { zh: "远程执行主机", en: "Execution Host" },
  description: {
    zh: "通过 SSH 打开远程工作区并在远端主机读写文件与运行命令",
    en: "Open remote workspaces over SSH and run assistant tools on the remote host",
  },
  icon: "terminal",
};
