// SPDX-License-Identifier: AGPL-3.0-only
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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
export function irohStreamToDuplex({ send, recv, conn }) {
  let reading = false;
  let closed = false;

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
      const writeFn = typeof send.writeAll === 'function' ? send.writeAll.bind(send) : send.write.bind(send);
      Promise.resolve(writeFn(bytes))
        .then(() => callback())
        .catch((error) => callback(error));
    },
    final(callback) {
      Promise.resolve(send.finish?.())
        .then(() => callback())
        .catch(() => callback());
    },
    destroy(error, callback) {
      closed = true;
      Promise.resolve()
        .then(() => send.finish?.())
        .catch(() => {})
        .then(() => recv.stop?.(0))
        .catch(() => {})
        .then(() => conn?.close?.(0, 'closed'))
        .catch(() => {})
        .finally(() => callback(error));
    },
  });

  return duplex;
}

/**
 * Starts an `@number0/iroh` v2 endpoint accepting `dsh-nsh/gateway/1` bidirectional streams
 * and forwarding each stream into `onStream(duplex)`.
 */
export async function startIrohAcceptor({ dataRoot, onStream, loadIroh, logger }) {
  const mod = loadIroh ? await loadIroh() : await import('@number0/iroh');
  const { Endpoint, SecretKey } = mod;
  if (!Endpoint || !SecretKey) {
    throw new Error('iroh/unavailable');
  }

  const secretBytes = loadOrCreateSecretBytes(dataRoot);
  const secretKey = typeof SecretKey.fromBytes === 'function'
    ? SecretKey.fromBytes(secretBytes)
    : SecretKey.generate();

  const endpoint = await Endpoint.bind({
    secretKey,
    alpns: [new Uint8Array(IROH_ALPN)],
  });

  const idStr = String(endpoint.id()).toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(idStr)) {
    await endpoint.close().catch(() => {});
    throw new Error('iroh/invalid-id');
  }

  const url = `iroh://${idStr}`;
  let stopped = false;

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
      (async () => {
        try {
          const conn = await incoming.accept();
          const bi = await conn.acceptBi();
          if (stopped) {
            conn.close?.(0, 'stopped');
            return;
          }
          const duplex = irohStreamToDuplex({ send: bi.send, recv: bi.recv, conn });
          onStream(duplex);
        } catch (error) {
          if (!stopped) logger?.debug?.(`iroh stream error: ${error?.message ?? error}`);
        }
      })();
    }
  })();

  return {
    url,
    endpointId: idStr,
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
