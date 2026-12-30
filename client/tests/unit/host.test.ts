// Offline only: no child processes, listeners, connections or user data.
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { randomBytes } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterEach, spyOn, test } from "bun:test";
import { deviceHandler, managementHandler } from "../../../runtime/agent-host/host.js";
import { Gateway, parseLink } from "../../../runtime/agent-host/lib/gateway/gateway.js";
import { DATA, Wire } from "../../../runtime/agent-host/lib/gateway/wire.js";

test("gateway: compress only negotiated, compressible DATA chunks", () => {
  const large = Buffer.alloc(16384, 42);
  const small = Buffer.alloc(100, 42);
  const random = randomBytes(16384);
  for (const deflate of [false, true]) {
    const packets: Buffer[] = [];
    const socket = Object.assign(new EventEmitter(), {
      write: (bytes: Buffer) => packets.push(bytes),
      destroy: () => {},
    });
    const wire = new Wire({
      socket,
      session: { encrypt: (b: Buffer) => b },
      initiator: false,
      messages: {},
      autostart: false,
      deflate,
    });
    try {
      for (const bytes of [large, small, random]) {
        wire.send(DATA, 9, bytes);
        const sent = packets.shift()!;
        const compressed = deflate && bytes === large;
        assert.equal(sent.readUInt16BE(), sent.length - 2);
        assert.equal(sent[2], compressed ? 8 : DATA);
        assert.equal(sent.readUInt32BE(3), 9);
        const body = sent.subarray(7);
        assert.deepEqual(compressed ? inflateRawSync(body) : body, bytes);
      }
    } finally {
      wire.close();
    }
  }
});

const authorized = { authorization: 'Bearer local-test' };
const peer = { cookie: 'dsh-go-agents-auth=paired-test' };
const route = '/dsh-go/v1/gateway';

async function request(handle, url, headers, body) {
  const req = Readable.from(body ? [Buffer.from(JSON.stringify(body))] : []);
  Object.assign(req, { headers, url, method: body ? 'POST' : 'GET' });
  const response = {
    writeHead(status) { this.status = status; },
    setHeader() {},
    end(data) { this.json = JSON.parse(data); },
  };
  await handle(req, response);
  return response;
}

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });
function setup() {
  const dataRoot = mkdtempSync(join(tmpdir(), 'nsh-gateway-test-'));
  cleanup.push(() => rmSync(dataRoot, { recursive: true, force: true }));
  const options = { dataRoot, name: 'test-device' };
  const gateway = new Gateway(options);
  cleanup.push(() => gateway.close());
  return { gateway, options, manage: managementHandler('local-test', gateway) };
}

test('management is bearer-only and does not expose any device service', async () => {
  const { manage } = setup();
  for (const headers of [{}, peer, { authorization: 'Bearer paired-test' }, { ...authorized, origin: 'null' }]) {
    assert.equal((await request(manage, route, headers)).status, 401);
  }
  assert.equal((await request(manage, '/', authorized)).json.name, 'dsh-go-agent-host');
  assert.equal((await request(manage, '/dsh-go/v1/dsh', authorized)).status, 404);
  const state = (await request(manage, route, authorized)).json;
  assert.equal(state.listening, false);
  assert.equal(state.pairing, null);
  assert.deepEqual(state.devices, []);
});

test('a paired device can ping and read sources but cannot administer the host or start DSH', async () => {
  const device = deviceHandler('paired-test');
  const ping = '/dsh-go/v1/agent-host?ping=1';
  assert.equal((await request(device, ping, authorized)).status, 401);
  const response = await request(device, ping, peer);
  assert.equal(response.json.v, 1);
  assert.equal((await request(device, response.json.source, peer)).json['host.js'], readFileSync(new URL('../../../runtime/agent-host/host.js', import.meta.url), 'utf8'));
  assert.equal((await request(device, '/dsh-go/v1/dsh', peer)).json.running, false);
  for (const path of [route, '/dsh-go/v1/agent-backends', '/dsh-go/v1/remote-account', '/connect']) {
    assert.equal((await request(device, path, peer)).status, 404);
  }
  for (const path of [route, '/dsh-go/v1/dsh', '/dsh-go/v1/agent-host']) {
    assert.equal((await request(device, path, peer, { action: 'start' })).status, 403);
  }
});

test('identity survives reopen, relay credentials never leave memory, invalid identity fails closed', async () => {
  const { manage, options, gateway } = setup();
  const res = await request(manage, route, authorized, { action: 'relay', enabled: true, url: 'https://example.invalid', token: 'session-only' });
  assert.equal(res.status, 200);
  assert.equal(res.json.relay.hasToken, true);
  assert.equal(JSON.stringify(res.json).includes('session-only'), false);
  const path = join(options.dataRoot, 'gateway', 'identity.json');
  assert.equal(readFileSync(path, 'utf8').includes('session-only'), false);
  gateway.close();
  const reopened = new Gateway(options);
  assert.equal(reopened.id, gateway.id);
  assert.equal(reopened.state().relay.hasToken, false);
  assert.equal(reopened.state().relay.enabled, false);
  reopened.close();
  writeFileSync(path, '{}');
  assert.throws(() => new Gateway(options), { code: 'invalid-identity' });
  assert.equal(readFileSync(path, 'utf8'), '{}');
});

test('pair link parsing uses the upstream v1 host key, route and one-time secret', () => {
  const key = Buffer.alloc(32, 7).toString('base64url');
  const prefix = `dnsh://pair?v=1&k=${key}&s=Zml4dHVyZQ`;
  assert.throws(() => parseLink(prefix), { code: 'bad-link' });
  const link = parseLink(`${prefix}&a=192.0.2.1:3222&n=Office`);
  assert.deepEqual(link.addresses, ['192.0.2.1:3222']);
  assert.equal(link.name, 'Office');
  assert.equal(link.publicKey, key);
});

test('a failed bind never publishes an unusable pairing link', async () => {
  const server = new EventEmitter();
  server.listen = () => queueMicrotask(() => server.emit('error', { code: 'EACCES' }));
  server.close = () => queueMicrotask(() => server.emit('close'));
  server.address = () => null;
  const stub = spyOn(net, 'createServer').mockImplementation(() => server);
  cleanup.push(() => stub.mockRestore());
  const { manage, gateway } = setup();
  const response = await request(manage, route, authorized, { action: 'pair' });
  assert.equal(response.status, 502);
  assert.equal(response.json.error.code, 'unreachable');
  assert.equal(gateway.state().pairing, null);
});
