# Computer use

Adapted from [@deepseek-ai/dsh-cua-animations 0.4.0-rc.1](https://github.com/deepseek-ai/deepseek-harness/tree/a27af8b2726eccfcbdbffc1c79b5100248bb81bc/packages/computer-use/cua-animations). The DSH web profile supplies the `cua-animations` entry. Its Windows or macOS animator draws the target window border and pointer on the connected computer.

Open **Plugins → DSH NSH Adapted → Computer use**. The card reflects the connected Host's `ui-cua.enabled` setting. The animator follows the official component, including changes made outside NSH. **Show operation animations** controls `ui-cua.blockAnimations`. Turning it off keeps static feedback. System reduced motion also applies.

On Windows x64, NSH supplies the upstream animator to newly launched Hosts that lack the native build. The official animator takes precedence when present. The Windows wheel for DSH 0.3.0-rc.2 also receives its matching computer use helper. [Packaging instructions and notices](native/package.py) describe these builds. Other platforms and externally launched Hosts use the animator installed on the Host.

The optional `cua-pointer` renderer needs a preview provider supplying app-cast overlays and source dimensions. NSH does not ship Desktop's shared-texture capture transport. Native window feedback runs independently of previews.
