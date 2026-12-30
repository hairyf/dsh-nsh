# dsh-nsh pairing host

This separate Node.js program is a modified version of [dsh-Go's agent host](https://github.com/ccch1mneyyy/dsh-Go/tree/da15c4d81b3c56b58c070838898fcb7a3df33d73/runtime/agent-host),
commit `da15c4d81b3c56b58c070838898fcb7a3df33d73`, under **AGPL-3.0-only** (see LICENSE).
Changes for dsh-nsh, 2026-12-25:

- `lib/gateway/noise.js` is the original source. `gateway.js`
  and `relay.js` retain the pairing, discovery, trust, LAN and blind relay
  protocols, without WebRTC, system firewall probes, ambient relay settings,
  agent execution or automatic access to DSH. Relay tokens are session-only.
- `host.js` and `main.js` replace the general-purpose host with a private
  management endpoint and a separate read-only device endpoint. The phone
  never gets the local management credential. Pairing does not grant access
  to a DSH account, local sessions, tools, files or other profiles. A separate
  desktop confirmation authorizes a single paired phone for the running local
  DSH instance. This volatile grant arrives over the parent pipe; the launch
  credential travels only in that peer’s encrypted handshake. Revocation
  closes the wire and removes its loopback routing permission.

Source is distributed as plain files in the application and is available
from the paired host's `GET /dsh-nsh/source` endpoint on the `agents` stream.
No npm install, generated files or external dependencies are needed. Run
`node main.js` from a dedicated private data directory with Node.js 22+;
the parent must keep stdin open. The management API uses the upstream
`host.json` descriptor. Only an authenticated pair action or a remembered
device enables the external Noise listener. Closing stdin terminates the host.

2026-12-30: The host also accepts Noise connections on a dedicated loopback
socket for an opt-in tunnel, and can join another desktop over WSS or TCP.

2026-12-30: `lib/gateway/account.js` and the gateway can also accept DSH
Remote v1 relay links. Account devices and their session grants live only
while that account is signed in. The host checks the client's Noise identity
against the account membership before showing it for desktop approval.

2026-12-30: `wire.js` supports negotiated raw DEFLATE on individual outgoing
data chunks. Credits count uncompressed bytes and legacy peers use plain data.
