# dsh-nsh-link

Official DeepSeek Harness (`>= 0.4.0-rc.1`) plugin for pairing the **official DSH desktop app** with **DSH NSH mobile** without installing the NSH desktop client.

## Features

- **Sidebar Footer Entry**: Adds a phone-link button next to your account status in the bottom-left sidebar footer. Clicking it opens the full Devices view in the main panel (just like the official Plugins view).
- **4 Pairing Transports**:
  - **LAN (`局域网`)**: Direct local Wi-Fi pairing via Noise IK encrypted TCP + UDP discovery.
  - **iroh (`iroh`)**: Built-in P2P + relay QUIC transport powered by `@number0/iroh` (zero external binaries).
  - **Cloudflare Quick Tunnel (`临时隧道`)**: On-demand SHA-256-verified `cloudflared` download with progress, cancel, retry, and 429 rate-limit feedback.
  - **Custom Tunnel (`自定义`)**: Bring your own `https://`, `wss://`, or `tcp://` reverse tunnel forwarding to the local gateway port.
- **Session Approval & Device Management**: Approve or revoke session access per paired device, remove devices, join another computer, or configure a self-hosted blind relay.

Switching tabs keeps active connections open. Stop an individual tunnel from its tab or disable pairing to close all connections. Select **换一个** to replace a used or expired QR code.

## Connect with a DSH Remote account

1. Install and enable **ds-harness-remote 0.7.0 or later** and **dsh-nsh-link** on the official DSH desktop. Sign in to DSH Remote on the desktop and in DSH NSH mobile.
2. Open DSH Remote **Settings → Third-party plugin permissions** (设置 → 第三方插件授权). Allow **dsh-nsh-link → `stream dsh-nsh-link/gateway`** for the trusted account connection.
3. Select the desktop in DSH NSH mobile. If you previously disabled pairing in Link, re-enable it on the desktop.
4. Open **Link → Paired Devices → Approve session access** (已配对的设备 → 授权会话) for the requesting phone. Reconnect from the phone. Use **撤销授权** to end that device’s session access.

## Requirements

- DeepSeek Harness `>= 0.4.0-rc.1`
- Node.js `>= 20.3.0`

## License

AGPL-3.0-only
