# Computer use animations

Adapted from [@deepseek-ai/dsh-cua-animations 0.4.0-rc.1](https://github.com/deepseek-ai/deepseek-harness/tree/a27af8b2726eccfcbdbffc1c79b5100248bb81bc/packages/computer-use/cua-animations). The DSH web profile supplies the `cua-animations` entry. Its Windows or macOS animator draws the target window border and pointer on the connected computer.

Open **Plugins → DSH NSH Adapted → Computer use animations**. When the host reports an available animator, **Show operation animations** controls the `ui-cua.blockAnimations` preference. Turning it off keeps static feedback. System reduced motion also applies. A source installation needs the upstream native build for the host platform.

For a source install, run `node native/build.mjs` in the Host's `@deepseek-ai/dsh-cua-animations` package with the .NET SDK on Windows or Swift on macOS, then restart the Host.

The optional `cua-pointer` renderer needs a preview provider supplying app-cast overlays and source dimensions. NSH does not ship Desktop's shared-texture capture transport. Native window feedback runs independently of previews.
