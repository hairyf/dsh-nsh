// SPDX-License-Identifier: AGPL-3.0-only
import { Duplex } from 'node:stream';
import { frame } from './wire.js';

export function registerRemote(scope, controller) {
  let current;
  let unregister;
  function bind() {
    const remote = scope.dsHarnessRemote;
    if (current === remote) return;
    if (current) {
      unregister?.();
      controller.clearRemoteAccess();
    }
    current = remote;
    unregister = remote?.registerPluginStream?.(scope, 'dsh-nsh-link/gateway', controller.acceptRemote);
  }
  bind();
  // Remote replaces its service in-place when the server changes. Cordis
  // preserves the provider fiber, so the inject callback alone won't run again.
  scope.on('internal/set', (_ctx, name, _value, _error, next) => {
    const changed = next();
    if (changed && name === 'dsHarnessRemote') bind();
    return changed;
  });
  scope.on('dispose', controller.clearRemoteAccess);
}

// DSH Remote acknowledges one write at a time. A Duplex preserves ordering and
// backpressure in both directions, including when a plugin grant is withdrawn.
export async function serveRemote(stream, gateway, peerDeviceId) {
  if (stream.signal.aborted) return;
  const socket = new Duplex({
    allowHalfOpen: false,
    read() {
      stream.read().then(
        (bytes) => this.push(bytes === null ? null : Buffer.from(bytes)),
        (error) => this.destroy(error),
      );
    },
    write(bytes, encoding, done) {
      stream.write(bytes).then(() => done(), done);
    },
    destroy(error, done) {
      stream.signal.removeEventListener('abort', abort);
      stream.close();
      done(error);
    },
  });
  const abort = () => socket.destroy();
  stream.signal.addEventListener('abort', abort, { once: true });
  const closed = new Promise((resolve) => socket.once('close', resolve));
  // Only the public identity is bootstrapped here. Never share a LAN pairing
  // secret. The regular gateway handshake still gates access to DSH sessions.
  const key = gateway.key.publicKey.toString('base64url');
  socket.write(frame(Buffer.from(JSON.stringify({ v: 1, key }))));
  gateway.acceptRemote(socket, peerDeviceId);
  await closed;
}
