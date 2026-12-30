// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { inflateRawSync } from 'node:zlib';
import { Endpoint, EndpointAddr, RelayMode } from '@number0/iroh';
import { createLinkController } from '../index.js';
import { IROH_ALPN } from '../lib/iroh.js';
import { generateKey, NoiseSession } from '../lib/noise.js';
import { DATA, OPEN, RESET, frame } from '../lib/wire.js';

async function handshake(conn, link, identity, hello) {
  const { send, recv } = await conn.openBi();
  const noise = new NoiseSession({
    initiator: true,
    privateKey: identity.privateKey,
    remotePublicKey: Buffer.from(link.get('k'), 'base64url'),
    prologue: Buffer.from('dsh-go-gateway/1'),
  });
  async function next() {
    const length = Buffer.from(await recv.readExact(2)).readUInt16BE();
    return Buffer.from(await recv.readExact(length));
  }
  const greeting = Buffer.from(JSON.stringify({ v: 1, name: 'phone', ...hello }));
  await send.writeAll(frame(noise.writeHandshake(greeting)));
  const reply = JSON.parse(noise.readHandshake(await next()));
  return {
    reply,
    async request() {
      const open = Buffer.concat([Buffer.from([OPEN, 0, 0, 0, 1]), Buffer.from('{"service":"dsh"}')]);
      await send.writeAll(frame(noise.encrypt(open)));
      return noise.decrypt(await next());
    },
  };
}

// The v2 addon distinguishes Incoming, Accepting and Connection. Exercise all
// three on loopback without needing a public relay or an installed DSH server.
test('real iroh reuses one transport but rechecks grants and compression per stream', { timeout: 15000 }, async (t) => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'dsh-link-iroh-'));
  const content = Buffer.from('session history '.repeat(512));
  const target = createServer(socket => socket.end(content));
  await new Promise(resolve => target.listen(0, '127.0.0.1', resolve));
  let host;
  const binds = [];
  const local = (options) => Endpoint.bind(options, RelayMode.disabled());
  async function bind(options) {
    binds.push(options.bindAddr);
    host = await local(options);
    return host;
  }
  const controller = createLinkController({
    dataRoot,
    ctx: { webServer: { origin: 'http://127.0.0.1:' + target.address().port, token: 'fixture' } },
    listen: { host: '127.0.0.1', port: 0, discoveryPort: null },
    loadIroh: async () => ({ Endpoint: { bind } }),
  });
  const phone = await local({});
  t.after(async () => {
    await phone.close();
    await controller.stopAll();
    target.close();
    rmSync(dataRoot, { recursive: true, force: true });
  });
  const start = () => controller.handleAction({ action: 'tunnel', mode: 'iroh' });
  const snapshot = await start();
  const link = new URL(snapshot.tunnelPairing.link).searchParams;
  const port = () => host.boundSockets().find(addr => addr.startsWith('0.0.0.0:')).split(':')[1];
  const original = port();
  const addr = new EndpointAddr(host.id(), null, ['127.0.0.1:' + original]);
  const conn = await phone.connect(addr, IROH_ALPN);
  const identity = generateKey();
  const pair = await handshake(conn, link, identity, { pair: link.get('s') });
  assert.equal(pair.reply.sessionApprovalRequired, true);
  assert.equal(pair.reply.sendData, undefined);
  assert.equal((await pair.request())[0], RESET);
  const id = controller.snapshot().gateway.devices[0].id;
  await controller.handleAction({ action: 'approve', id });
  const compressed = await handshake(conn, link, identity, { acceptData: 'deflate-raw' });
  assert.equal(compressed.reply.sessionToken, 'fixture');
  assert.equal(compressed.reply.sendData, 'deflate-raw');
  const chunk = await compressed.request();
  assert.equal(chunk[0], 8);
  assert.deepEqual(inflateRawSync(chunk.subarray(5)), content);
  const legacy = await handshake(conn, link, identity, {});
  const plain = await legacy.request();
  assert.equal(plain[0], DATA);
  assert.deepEqual(plain.subarray(5), content);
  await controller.handleAction({ action: 'revoke', id });
  const revoked = await handshake(conn, link, identity, {});
  assert.equal(revoked.reply.sessionApprovalRequired, true);
  assert.equal((await revoked.request())[0], RESET);
  conn.close(0n, Buffer.from('done'));
  await controller.handleAction({ action: 'tunnel', mode: 'stop' });
  const restarted = await start();
  assert.equal(restarted.tunnel.url, snapshot.tunnel.url);
  // A closing QUIC socket may still own the port on Windows. Try the saved
  // port first, then fall back to an available port if it is occupied.
  assert.equal(binds[1], '0.0.0.0:' + original);
  if (binds.length === 2) assert.equal(port(), original);
  else assert.deepEqual(binds.slice(2), [undefined]);
});
