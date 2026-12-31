# Third Kernel

Adapted from [dsh-third-kernel 0.5.1](https://github.com/hairyf/dsh-third-kernel/tree/dd334bda30b2f9bf7adb3baad332d8c5910f3d15) for DSH 0.4.0-rc.1 and Cordis 4.3 under the [MIT license](LICENSE).

Enable the host plugin and sign in to the CLI on the DSH host. Run `/kernel` to detect kernels. If the service is unreachable, check your connection and select **Re-detect**. In a session you can also refresh models, choose a model and reasoning effort, or restore the previous model. The App mounts the picker at the right edge of the composer toolbar. Select the active kernel again to restore the previous model. Each selection applies to the current draft or session.

The adapter uses the authenticated `dsh/http` bridge. Open the plugin configuration to manage host CLI installation, login, updates and removal. The host determines which actions are supported.
