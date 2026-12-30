# 桌面 SSH 远程工作区

在 **创建项目** 中选择 **SSH**，或按 **Ctrl+Shift+O**（macOS 用 **⌘⇧O**）。打开目录后，在原来的聊天页继续工作。远程项目和本地项目列在一起。将鼠标悬停在远程项目上可查看最近一次 SSH 往返延迟。

侧栏的绿色信号格表示从本机发出请求到收到远程工作区完整响应的时间，包含远端处理时间。延迟不超过 60、150、300 毫秒时分别显示 4、3、2 格，超过 300 毫秒显示 1 格。连接后立即测量，每次完成后间隔 10 秒再测。通道忙时跳过本次测量，2 秒后重试。等待响应超过 5 秒或数据超过 30 秒未更新时清空填充，悬停可查看状态。测量超时不会主动断开 SSH。

## 首次连接

1. 本机需安装 OpenSSH。首次连接先在终端用 `ssh devbox` 或 `ssh -p 22 user@host` 连到主机，经可信渠道核对指纹后再接受，以便 OpenSSH 在 known_hosts 中记录主机密钥。密码和密钥登录都要求主机密钥已受信任。
2. 本机和远端均无需安装 Python。浏览、编辑、搜索和 Git 操作复用 DSH 官方执行主机守护进程（由 `@deepseek-ai/dsh-exec-host-ssh` 自动复用或安装托管 Node 24 与 ripgrep），支持 Linux、macOS 和 Windows 远端主机。Git 面板需要 Git。
3. 选择已有主机，或点 **添加主机**。可将 `dev@host:2222` 粘贴到主机名输入框，用户名和端口会自动填入。需要自定义密钥或跳板时，请选择 `~/.ssh/config` 中的 Host 别名。
4. 选择 **SSH 密钥** 或 **密码**。密钥模式使用 OpenSSH 和 ssh-agent，需要解锁的私钥请先加入 ssh-agent。密码仅用于本次连接，不会保存。暂不支持键盘交互式认证和多因素验证。
5. 输入绝对路径、`~` 或 `~/projects/app`。新主机可直接 **保存并连接**，也可选 **仅保存** 后再浏览目录。打开工作区时，DSH 可能会在服务器用户缓存中初始化执行组件及运行依赖。仅在可信主机上打开项目。
6. 在主机列表选好主机后，点 **浏览** 可选择目录。在目标位置点 **新建文件夹**，输入名称后按回车即可创建并进入。点 **选择此目录** 返回，确认路径后点 **打开工作区**。浏览会临时登录，打开项目会再次使用本次输入。

若首次升级后提示 `ssh/agent-unavailable`，检查网络与远程运行环境，并确保桌面端以正常模式启动了支持执行主机的 DSH 引擎。旧版、已在运行但没有加载扩展的共享引擎和安全模式可能无法使用此功能。

### Windows 上的运行时兼容性

如果 Electron 版 DSH 与远程 Node 的序列化格式不兼容，连接可能会报 `Unable to deserialize cloned data`。在 Windows 上，若 PATH 中的 DSH 来自桌面版，且 NSH 已在 DSH 主目录下的 `dsh-runtimes/nsh-runtime/npm` 安装同版本的 `@deepseek-ai/dsh`，NSH 会优先使用该 Node 版。显式设置的 `DSH_BIN` 和已选定的引擎更新仍然优先。修改配置后需重启本机引擎。

## 用主聊天工作

- 输入 `/add-dir` 查看服务器上的工作目录。`/init` 在该目录创建 `AGENTS.md`，已有文件会保留。
- 使用支持工具的模型，直接在主输入框里发任务，例如「读取 @hello.py，把输出改成 43，在服务器运行 python3 hello.py 并报告结果」。输入 `@` 可从远程项目查找文件。主聊天沿用已有模型设置、会话历史、权限和审批。代码、工具结果和命令输出可能提供给当前模型，请选择允许该模型处理的项目。
- Agent 读取服务器上已保存的代码。完成一轮后，文件树和没有本地改动的文件会刷新。若有未保存的草稿，先保存再要求 Agent 修改。编辑器保存时会检查版本冲突。
- 远程命令使用 DSH 的 Bash 工具。若目标机缺少沙箱支持（例如 Linux 上的 bubblewrap），受限命令可能失败。根据提示核对主机、目录、命令和权限范围。程序不会自动提高权限。手动终端的工作目录、环境变量和后台进程不会传给 Agent。

## 编辑和运行

从聊天页的 **概览** 或工作区的 **新标签页** 打开文件、审查或终端。

- 在 **文件** 中，选中文件夹后用文件树下方的按钮新建文件或目录。选中条目可以重命名或删除。仅允许删除文件和空目录。用 **选择根目录** 回到项目根目录。通过 **文件操作** 切换已打开的文件。
- 编辑器支持不超过 1 MiB 的 UTF-8 文本。用 **Ctrl+S** 或 **保存** 直接写回服务器。如果服务器版本已经改变，原草稿会保留。可查看服务器版本、另存为新文件，或确认放弃编辑并重新加载。
- **搜索** 按大小写匹配字面文本。点击结果定位到对应行。搜索会跳过常见依赖和构建目录，最多返回 200 条匹配。大型目录的列表、搜索和差异可能截断。
- **审查** 显示远程 Git 改动，点击文件查看差异。暂存和提交请在终端中执行。
- 终端从项目目录启动，使用远程账号的实际权限，可以切换到其他目录。文件树的读写范围限于所选目录，不跟随符号链接。请先确认当前主机、用户和命令的影响范围。

## 项目与恢复

绿色信号格表示已连接，灰色空心信号格表示已断开。悬停可查看主机和路径。在项目菜单中可断开或重新连接。如果本机找不到匹配的连接记录，请重新选择主机并确认目录。移除远程项目前，请先断开连接。

通过工作区列表切换会话，也可以在项目旁新建对话。终端首次打开时才启动。切换标签页或收起工作区会保留终端和编辑内容。用 **新建终端** 可以同时打开多个终端。

断开连接会结束编辑器的 SSH 通道与终端。需要停止正在执行的 Agent 任务时，先在主聊天点 **停止**。断开连接不会撤销已执行的操作。断线期间仍可编辑草稿。点 **重新连接** 后可以继续发送，使用密码时需重新输入。发送前会核对会话的执行主机和目录，目标不匹配时会保留草稿。

未保存的草稿只保留在当前进程内。重新连接相同 SSH 地址、账号、远程主机和目录时恢复。退出或重载应用前请保存。文件按内容版本检查并在同目录原子替换，保留普通权限位。不要依赖此方式保留硬链接、ACL、扩展属性或文件所有者。

## 实现与验证

`plugins/adapt/exec-host/` 负责 `@deepseek-ai/dsh-client-ui-exec-host` 适配并分别通过 `plugins/registry/app.ts`、`plugins/registry/catalog.ts` 和 `plugins/registry/native.rs` 集中注册。通用 SSH 传输（`client/app/features/ssh-workspace/` 与 `server/src/ssh_workspace.rs`）通过桌面原生后端的 `sshWorkspace/*` 请求通信。文件、搜索与 Git 通过 DSH 官方执行主机守护进程（内置插件 `plugins/internal/exec-host-ops/`）运行，不依赖 Python；远程终端通过原生 `ssh -tt` 接入现有 PTY 后端。连接操作不注册到 HTTP 接口。

DSH 的项目列表使用本机目录作为索引。应用在 DSH 主目录下的 `dsh-nsh/ssh-projects/` 建立空目录作为项目标识，源码保留在服务器。手动主机的配置位于当前 profile 的 `.nsh/ssh-hosts/hosts.conf`，不含私钥。应用不改写用户的 SSH 配置。

主聊天沿用 `sessions/prompt`。服务端在提交任务前通过 DSH 的 `execHostOption` 核对并绑定执行主机和目录。Windows 上的 `plugins/internal/remote-bash/` 通过 `plugins/registry/native.rs` 接入，只给选定执行主机的会话提供 DSH 自带的 Bash 工具。

密码模式在工作区打开期间使用本机内存（`Zeroizing<String>`）中的回环 `SSH_ASKPASS` 代理（`plugins/adapt/exec-host/server/ssh-wrapper.cjs` 与 `server/src/runtime/askpass.cjs`）应答目标主机的密码提示，工作区断开时立即清零并删除临时回环路由文件。密码不会写入应用配置、磁盘、命令参数、环境变量或模型消息。密钥模式沿用 DSH 原生 SSH 连接。

工作区连接空闲时，OpenSSH 每 10 秒发送一次保活请求，允许连续 6 次没有回应。已连接的编辑器请求最多等待 70 秒。短暂的网络中断恢复后，原连接仍有效时可继续使用。如果连接已失效，重新连接后请先检查上一次操作的结果。工作区不会自动重发命令或写入请求。

```sh
bun test client/tests/unit/ssh-workbench.test.ts plugins/internal/exec-host-ops/server/ops.test.mjs
cargo test --locked -p dsh-nsh-server --lib ssh_
nsh test plugins/adapt/exec-host/app/ssh-workspace.test.ts client/app/tests/ssh-files.test.ts client/app/tests/ssh-review.test.ts
nsh check .
```

桌面测试与远端操作单元测试均可在 Windows、macOS、Linux 本地运行，不依赖 Python 或外部 SSH 服务器。
