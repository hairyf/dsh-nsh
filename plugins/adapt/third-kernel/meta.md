# Third Kernel

Adapted from `dsh-third-kernel` 0.4.4. Enable the host plugin and install and sign in to the desired CLI on the DSH host. Run `/kernel` in an existing DSH session to detect kernels, refresh models, choose a model and reasoning effort, or restore the previous non-plugin model. The App mounts the picker at the right edge of the composer toolbar. Select the active kernel again to restore the previous model. Selection does not change the NSH default for new sessions.

The adapter uses the authenticated `dsh/http` bridge. Open the plugin configuration to manage host CLI installation, login, updates and removal. The host determines which actions are supported.
