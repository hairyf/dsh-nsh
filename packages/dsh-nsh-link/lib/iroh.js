// SPDX-License-Identifier: AGPL-3.0-only
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isIPv4 } from 'node:net';
import { Duplex } from 'node:stream';

export const IROH_ALPN = Buffer.from('dsh-nsh/gateway/1');

function loadOrCreateSecretBytes(dataRoot) {
  const dir = join(dataRoot, 'gateway');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const keyPath = join(dir, 'iroh-secret.key');
  try {
    const existing = readFileSync(keyPath);
    if (existing.length === 32) return new Uint8Array(existing);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const fresh = randomBytes(32);
  const tmpPath = `${keyPath}.${process.pid}.tmp`;
  writeFileSync(tmpPath, fresh, { flag: 'wx', mode: 0o600 });
  renameSync(tmpPath, keyPath);
  return new Uint8Array(fresh);
}

/**
 * Wraps an `@number0/iroh` v2 bidirectional QUIC stream (`{ send, recv }`) into a Node `Duplex`
 * compatible with `Gateway.acceptTunnel`.
 */
export function irohStreamToDuplex({ send, recv }) {
  let reading = false;
  let closed = false;
  let finished = false;

  const duplex = new Duplex({
    allowHalfOpen: false,
    read() {
      if (reading || closed) return;
      reading = true;
      (async () => {
        try {
          while (!closed && !duplex.destroyed) {
            const chunk = await recv.read(16384);
            if (chunk === null || chunk === undefined || chunk.length === 0) {
              duplex.push(null);
              break;
            }
            const ok = duplex.push(Buffer.from(chunk));
            if (!ok) break;
          }
        } catch (error) {
          if (!closed && !duplex.destroyed) duplex.destroy(error);
        } finally {
          reading = false;
        }
      })();
    },
    write(chunk, _encoding, callback) {
      if (closed) return callback(new Error('iroh stream closed'));
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
      send.writeAll(bytes).then(() => callback(), callback);
    },
    final(callback) {
      finished = true;
      send.finish().then(() => callback(), callback);
    },
    destroy(error, callback) {
      closed = true;
      // End just this stream. Approval reconnects over the existing QUIC link.
      if (!finished) send.finish().catch(() => {});
      recv.stop(0n).catch(() => {});
      callback(error);
    },
  });

  return duplex;
}

// Only routes understood by NSH's iroh_hints. Refresh on every QR snapshot:
// the LAN address is often available before the home relay is known.
function addressHints(addr) {
  if (!addr) return [];
  const hints = new Set();
  for (const socket of addr.directAddresses()) {
    const [host, port] = socket.split(':');
    if (!isIPv4(host) || !/^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/.test(host)) continue;
    if (Number.isInteger(+port) && +port > 0 && +port <= 65535) hints.add(socket);
    if (hints.size === 4) break;
  }
  const relay = addr.relayUrl();
  if (relay) {
    const host = new URL(relay).hostname.replace(/\.?$/, '.');
    if (/^(use1|usw1|euc1|aps1)-1\.relay\.n0\.iroh\.link\.$/.test(host)) hints.add(host);
  }
  return [...hints];
}

async function bindEndpoint(Endpoint, dataRoot) {
  const options = { secretKey: loadOrCreateSecretBytes(dataRoot), alpns: [new Uint8Array(IROH_ALPN)] };
  const file = join(dataRoot, 'gateway', 'iroh-port');
  let saved;
  try { saved = Number(readFileSync(file, 'utf8')); } catch { /* first bind */ }
  let endpoint;
  if (Number.isInteger(saved) && saved >= 1024 && saved <= 65535) {
    endpoint = await Endpoint.bind({ ...options, bindAddr: '0.0.0.0:' + saved }).catch(() => null);
  }
  endpoint ??= await Endpoint.bind(options);
  const socket = endpoint.boundSockets?.().find(addr => isIPv4(addr.split(':')[0]));
  const port = socket?.split(':')[1];
  if (port && +port !== saved) {
    try { writeFileSync(file, port, { mode: 0o600 }); } catch { /* optional reconnect hint */ }
  }
  return endpoint;
}

async function acceptStreams(incoming, onStream) {
  const accepting = await incoming.accept();
  const conn = await accepting.connect();
  // Match the standalone desktop's bounded reuse window. Every accepted
  // stream still gets its own Noise handshake and current session grant.
  const streams = new Set();
  const idle = () => setTimeout(() => conn.close(0n, Buffer.from('idle')), 95_000).unref();
  let timer = idle();
  try {
    conn.setMaxConcurrentBiStreams(4n);
    while (true) {
      const bi = await conn.acceptBi();
      clearTimeout(timer);
      const socket = irohStreamToDuplex(bi);
      streams.add(socket);
      socket.once('close', () => {
        if (streams.delete(socket) && !streams.size) timer = idle();
      });
      onStream(socket);
    }
  } finally {
    clearTimeout(timer);
    for (const socket of streams) socket.destroy();
    streams.clear();
    conn.close(0n, Buffer.from('closed'));
  }
}

/**
 * Starts an `@number0/iroh` v2 endpoint accepting `dsh-nsh/gateway/1` bidirectional streams
 * and forwarding each stream into `onStream(duplex)`.
 */
export async function startIrohAcceptor({ dataRoot, onStream, loadIroh, logger }) {
  const mod = loadIroh ? await loadIroh() : await import('@number0/iroh');
  const { Endpoint } = mod;
  if (!Endpoint) {
    throw new Error('iroh/unavailable');
  }

  const endpoint = await bindEndpoint(Endpoint, dataRoot);

  const idStr = String(endpoint.id()).toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(idStr)) {
    await endpoint.close().catch(() => {});
    throw new Error('iroh/invalid-id');
  }

  const url = `iroh://${idStr}`;
  let stopped = false;
  let clients = 0;

  const loop = (async () => {
    while (!stopped) {
      let incoming;
      try {
        incoming = await endpoint.acceptNext();
      } catch (error) {
        if (!stopped) logger?.debug?.(`iroh acceptNext error: ${error?.message ?? error}`);
        break;
      }
      if (!incoming || stopped) break;
      if (clients >= 64) {
        void incoming.refuse().catch(() => {});
        continue;
      }
      clients++;
      void acceptStreams(incoming, socket => stopped ? socket.destroy() : onStream(socket))
        .catch(error => { if (!stopped) logger?.debug?.(`iroh stream closed: ${error?.message ?? error}`); })
        .finally(() => { clients--; });
    }
  })();

  return {
    url,
    endpointId: idStr,
    hints: () => stopped ? [] : addressHints(endpoint.addr?.()),
    async stop() {
      stopped = true;
      await endpoint.close().catch(() => {});
      await Promise.race([
        loop.catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 100).unref()),
      ]);
    },
  };
}
