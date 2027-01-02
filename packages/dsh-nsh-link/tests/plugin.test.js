// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, duplexPair } from 'node:stream';
import { test } from 'node:test';
import vm from 'node:vm';
import QRCode from 'qrcode';
import { apply, createLinkController, encodeQrRows, inject } from '../index.js';
import { resolveDshTarget } from '../lib/dsh-target.js';
import { customTunnelUrl } from '../lib/tunnel.js';
import { dialGateway } from '../lib/gateway.js';
import { generateKey } from '../lib/noise.js';

const pkgRoot = new URL('../', import.meta.url);
const repoRoot = new URL('../../../', import.meta.url);

test('pairing QR rows preserve the encoder orientation including asymmetric data modules', () => {
  const link = 'dnsh://pair?v=1&k=' + 'A'.repeat(43) + '&s=AA&t=iroh%3A%2F%2F' + 'a7'.repeat(32);
  const qr = QRCode.create(link, { errorCorrectionLevel: 'M' });
  assert.equal(encodeQrRows(link).join(''), qr.modules.data.join(''));
});

function mockReq(method, url, body) {
  const payload = body === undefined ? '' : JSON.stringify(body);
  const req = Readable.from(payload ? [Buffer.from(payload)] : []);
  req.method = method;
  req.url = url;
  req.headers = { 'content-type': 'application/json' };
  return req;
}

function mockRes() {
  let status = 200;
  let headers = {};
  let text = '';
  return {
    writeHead(s, h) {
      status = s;
      headers = h ?? {};
    },
    end(chunk) {
      if (chunk) text += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
    },
    result() {
      return { status, headers, body: text ? JSON.parse(text) : null };
    },
  };
}

test('package.json and cordis.patch.yml match DSH >=0.4.0-rc.1 plugin contract', () => {
  const pkg = JSON.parse(readFileSync(new URL('package.json', pkgRoot), 'utf8'));
  assert.equal(pkg.name, 'dsh-nsh-link');
  assert.equal(pkg.icon, './icon.svg');
  assert.equal(pkg.exports['.'], './index.js');
  assert.equal(pkg.exports['./client'], './client.js');
  assert.equal(pkg.exports['./icon'], './icon.svg');
  assert.equal(pkg.exports['./cordis.patch.yml'], './cordis.patch.yml');
  assert.equal(pkg.peerDependencies['@deepseek-ai/dsh'], '>=0.4.0-rc.1');
  assert.equal(pkg.peerDependencies['@deepseek-ai/dsh-client-ui-primitives'], '>=0.4.0-rc.1');
  assert.ok(pkg.dependencies['@number0/iroh'], '@number0/iroh must be in dependencies');
  assert.equal(pkg.devDependencies?.['@number0/iroh'], undefined);
  assert.equal(pkg.dsh?.bundle?.patch, './cordis.patch.yml');
  assert.deepEqual(inject, ['webServer']);
  assert.equal(pkg.dsh?.client?.platform, 'web');
  assert.ok(Array.isArray(pkg.dsh?.client?.inject));
  assert.ok(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-primitives'));

  const patch = readFileSync(new URL('cordis.patch.yml', pkgRoot), 'utf8');
  assert.match(patch, /-\s+insert:/);
  assert.match(patch, /name:\s*dsh-nsh-link/);

  const pluginIcon = readFileSync(new URL('icon.svg', pkgRoot), 'utf8').replaceAll('\r\n', '\n');
  const repoLogo = readFileSync(new URL('assets/icon.svg', repoRoot), 'utf8').replaceAll('\r\n', '\n');
  assert.equal(pluginIcon, repoLogo, 'Plugin icon.svg must match assets/icon.svg');
});

test('resolveDshTarget extracts loopback port and token from authenticatedUrl and entry-url event', () => {
  const viaAuthUrl = resolveDshTarget({
    webServer: { getOrigin: () => new URL('http://127.0.0.1:43210') },
    connection: { authenticatedUrl: (u) => `${u}?token=secret-abc` },
  });
  assert.deepEqual(viaAuthUrl, { port: 43210, token: 'secret-abc' });

  const viaEvent = resolveDshTarget({
    webServer: { getOrigin: () => new URL('http://127.0.0.1:43211') },
    emit(_target, event, origin, entries) {
      if (event === 'webserver/entry-url') entries.push(`${origin}#token=hash-tok`);
    },
  });
  assert.deepEqual(viaEvent, { port: 43211, token: 'hash-tok' });
});

test('host plugin route lifecycle: start, dnsh:// QR, iroh, custom tunnel, auth, and dispose', async () => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'dsh-nsh-link-test-'));
  let registered = null;
  let disposedRoute = false;
  const disposeCallbacks = [];
  const fakeIrohId = 'a'.repeat(64);
  let irohClosed = false;

  const mockLoadIroh = async () => ({
    Endpoint: {
      async bind({ secretKey }) {
        assert.ok(secretKey instanceof Uint8Array);
        assert.equal(secretKey.length, 32);
        let wakeAccept;
        return {
          id: () => fakeIrohId,
          addr: () => ({
            directAddresses: () => ['127.0.0.1:51234', '192.168.1.3:51234', '192.168.1.3:51234', '10.0.0.1:0', '192.0.2.7:1234'],
            relayUrl: () => 'https://aps1-1.relay.n0.iroh.link./',
          }),
          boundSockets: () => ['0.0.0.0:51234'],
          acceptNext: () => new Promise((resolve) => { wakeAccept = resolve; }),
          async close() {
            irohClosed = true;
            wakeAccept?.(null);
          },
        };
      },
    },
  });

  const ctx = {
    inject(services, activate) {
      assert.deepEqual(services, ['dsHarnessRemote']);
      const scope = {
        on() {},
        dsHarnessRemote: {
          registerPluginStream(owner, endpoint, handler) {
            assert.equal(owner, scope);
            assert.equal(endpoint, 'dsh-nsh-link/gateway');
            assert.equal(typeof handler, 'function');
          },
        },
      };
      activate(scope);
    },
    webServer: {
      getOrigin: () => new URL('http://127.0.0.1:41234'),
      register(route) {
        registered = route;
        return () => {
          disposedRoute = true;
        };
      },
    },
    connection: {
      authenticatedUrl: (u) => `${u}?token=dsh-tok-123`,
    },
    on(event, fn) {
      if (event === 'dispose') disposeCallbacks.push(fn);
    },
  };

  try {
    apply(ctx, {
      dataRoot,
      loadIroh: mockLoadIroh,
      listen: { host: '127.0.0.1', port: 0, discoveryPort: null },
    });

    assert.ok(registered);
    assert.equal(registered.kind, 'prefix');
    assert.equal(registered.path, '/dsh-nsh-link');
    assert.equal(registered.auth, 'required');

    // Non-owner peer is rejected with 403
    const forbiddenRes = mockRes();
    await registered.handler(mockReq('GET', '/dsh-nsh-link/status'), forbiddenRes, { principal: 'guest' });
    assert.equal(forbiddenRes.result().status, 403);

    // Owner sees disabled by default
    const ownerPeer = { principal: { kind: 'owner' } };
    const statusRes = mockRes();
    await registered.handler(mockReq('GET', '/dsh-nsh-link/status'), statusRes, ownerPeer);
    assert.equal(statusRes.result().status, 200);
    assert.equal(statusRes.result().body.enabled, false);
    assert.equal(statusRes.result().body.dshTargetReady, true);

    // Start pairing -> generates dnsh://pair link and qrRows
    const startRes = mockRes();
    await registered.handler(mockReq('POST', '/dsh-nsh-link/action', { action: 'start' }), startRes, ownerPeer);
    const started = startRes.result();
    assert.equal(started.status, 200);
    assert.equal(started.body.enabled, true);
    assert.match(started.body.pairing.link, /^dnsh:\/\/pair\?v=1&/);
    assert.ok(Array.isArray(started.body.pairing.qrRows) && started.body.pairing.qrRows.length > 10);

    // Enable iroh tunnel -> produces iroh://64-hex and tunnelPairing
    const irohRes = mockRes();
    await registered.handler(
      mockReq('POST', '/dsh-nsh-link/action', { action: 'tunnel', mode: 'iroh' }),
      irohRes,
      ownerPeer,
    );
    const irohOut = irohRes.result();
    assert.equal(irohOut.status, 200);
    assert.equal(irohOut.body.tunnel.status, 'ready');
    assert.equal(irohOut.body.tunnel.url, `iroh://${fakeIrohId}`);
    assert.ok(irohOut.body.tunnelPairing.link.includes(encodeURIComponent(`iroh://${fakeIrohId}`)));
    assert.ok(irohOut.body.tunnelPairing.qrRows.length > 10);
    const params = new URL(irohOut.body.tunnelPairing.link).searchParams;
    assert.equal(params.get('i'), '192.168.1.3:51234,aps1-1.relay.n0.iroh.link.');
    assert.equal(params.has('a'), false);
    assert.equal(new URL(irohOut.body.pairing.link).searchParams.has('i'), false);

    // Custom tunnel normalizes https -> wss and starts loopback bridge
    const customRes = mockRes();
    await registered.handler(
      mockReq('POST', '/dsh-nsh-link/action', {
        action: 'tunnel',
        mode: 'custom',
        url: 'https://pair.example.com',
      }),
      customRes,
      ownerPeer,
    );
    const customOut = customRes.result();
    assert.equal(customOut.status, 200);
    assert.equal(irohClosed, false);
    assert.equal(customOut.body.tunnels.iroh.status, 'ready');
    assert.equal(customOut.body.tunnels.iroh.pairing.link, irohOut.body.tunnelPairing.link);
    assert.equal(customOut.body.tunnels.custom.pairing.link, customOut.body.tunnelPairing.link);
    assert.equal(customOut.body.tunnel.status, 'ready');
    assert.equal(new URL(customOut.body.tunnelPairing.link).searchParams.has('i'), false);
    assert.equal(customOut.body.tunnel.url, 'wss://pair.example.com/');
    assert.match(customOut.body.tunnel.localAddress, /^127\.0\.0\.1:\d+$/);

    // Invalid custom tunnel returns 400
    const badCustomRes = mockRes();
    await registered.handler(
      mockReq('POST', '/dsh-nsh-link/action', {
        action: 'tunnel',
        mode: 'custom',
        url: 'http://insecure.example.com',
      }),
      badCustomRes,
      ownerPeer,
    );
    assert.equal(badCustomRes.result().status, 400);

    const stopped = mockRes();
    await registered.handler(
      mockReq('POST', '/dsh-nsh-link/action', { action: 'tunnel', mode: 'stop', target: 'iroh' }),
      stopped,
      ownerPeer,
    );
    assert.equal(irohClosed, true);
    assert.equal(stopped.result().body.tunnels.iroh.status, 'off');
    assert.equal(stopped.result().body.tunnels.custom.status, 'ready');

    // Dispose cleans up route & servers
    for (const fn of disposeCallbacks) fn();
    assert.equal(disposedRoute, true);
  } finally {
    rmSync(dataRoot, { recursive: true, force: true });
  }
});

test('DSH Remote streams bind account peers to individual session grants without consuming a QR', async (t) => {
  const dataRoot = mkdtempSync(join(tmpdir(), 'dsh-nsh-link-remote-'));
  const controller = createLinkController({
    dataRoot,
    ctx: { webServer: { origin: 'http://127.0.0.1:41234', token: 'fixture' } },
    listen: { host: '127.0.0.1', port: 0, discoveryPort: null },
  });
  t.after(async () => {
    await controller.stopAll();
    rmSync(dataRoot, { recursive: true, force: true });
  });

  const identity = generateKey();
  async function connect(peer, key = identity) {
    const [socket, remote] = duplexPair();
    const abort = new AbortController();
    const reader = remote[Symbol.asyncIterator]();
    const closed = controller.acceptRemote({
      signal: abort.signal,
      read: async () => (await reader.next()).value ?? null,
      write: async (bytes) => { remote.write(bytes); },
      close: () => remote.destroy(),
    }, peer);
    const header = await new Promise((resolve) => socket.once('data', resolve));
    assert.equal(header.readUInt16BE(0), header.length - 2);
    const hello = JSON.parse(header.subarray(2));
    assert.deepEqual(Object.keys(hello).sort(), ['key', 'v']);
    assert.equal(hello.v, 1);
    try {
      const { reply } = await dialGateway({ socket, hostKey: Buffer.from(hello.key, 'base64url'), identity: key });
      return reply;
    } finally {
      abort.abort();
      await closed;
      socket.destroy();
    }
  }

  const start = await controller.handleAction({ action: 'start' });
  assert.equal((await connect('phone')).sessionApprovalRequired, true);
  const snapshot = controller.snapshot();
  assert.equal(snapshot.pairing.link, start.pairing.link);
  const id = snapshot.gateway.devices[0].id;
  await controller.handleAction({ action: 'approve', id });
  assert.equal((await connect('phone')).sessionToken, 'fixture');
  assert.equal((await connect('tablet')).sessionApprovalRequired, true);
  await assert.rejects(connect('phone', generateKey()), { code: 'unknown' });
  controller.clearRemoteAccess();
  assert.equal((await connect('phone')).sessionApprovalRequired, true);
  await controller.handleAction({ action: 'approve', id });
  await controller.handleAction({ action: 'revoke', id });
  assert.equal((await connect('phone')).sessionApprovalRequired, true);
  await controller.handleAction({ action: 'approve', id });
  await controller.handleAction({ action: 'stop' });
  let refused = false;
  await controller.acceptRemote({ close: () => { refused = true; } }, 'phone');
  assert.equal(refused, true);
  assert.equal(controller.snapshot().enabled, false);
  await controller.handleAction({ action: 'start' });
  assert.equal((await connect('phone')).sessionApprovalRequired, true);
});

test('client.js registers sidebar.footer.action (phone icon) and main panel via __ModuleLoader__', () => {
  const source = readFileSync(new URL('client.js', pkgRoot), 'utf8');
  let loaded = null;
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(entry) {
          loaded = entry;
        },
      },
    },
    navigator: { language: 'zh-CN' },
  };
  sandbox.globalThis = sandbox.window;
  vm.runInNewContext(source, sandbox);

  assert.ok(loaded);
  assert.equal(loaded.id, 'dsh-nsh-link');

  let stateIdx = 0;
  let stateValues = [];
  const fakeReact = {
    Fragment: Symbol('Fragment'),
    createElement(type, props, ...children) {
      return { type, props: props ?? {}, children };
    },
    useState(init) {
      const idx = stateIdx++;
      if (!(idx in stateValues)) {
        stateValues[idx] = typeof init === 'function' ? init() : init;
      }
      return [stateValues[idx], (v) => { stateValues[idx] = typeof v === 'function' ? v(stateValues[idx]) : v; }];
    },
    useEffect() {},
  };
  let segmentedTabsProps = null;
  const fakePrimitives = {
    Button: () => null,
    Input: () => null,
    Switch: () => null,
    Tag: () => null,
    Tooltip: (p) => p.children,
    Modal: () => null,
    StateDot: () => null,
    SegmentedTabs: (p) => {
      segmentedTabsProps = p;
      return { type: 'SegmentedTabs', props: p, children: [] };
    },
  };

  let requiredPrimitivesClient = false;
  const exportsObj = loaded.factory((id) => {
    if (id === 'react') return fakeReact;
    if (id === '@deepseek-ai/dsh-client-ui-primitives/client') {
      requiredPrimitivesClient = true;
      return fakePrimitives;
    }
    throw new Error(`Unexpected require: ${id}`);
  });

  assert.equal(requiredPrimitivesClient, true, 'must load @deepseek-ai/dsh-client-ui-primitives/client');
  assert.deepEqual(Array.from(exportsObj.inject), ['slots', 'layout']);

  const slots = [];
  const selectedPanels = [];
  const mockCtx = {
    slots: {
      inject(slotName, factoryFn) {
        slots.push({ slotName, entry: factoryFn() });
      },
      register(meta, component) {
        return { meta, component };
      },
    },
    layout: {
      selectPanel(key) {
        selectedPanels.push(key);
      },
    },
  };

  exportsObj.apply(mockCtx);
  assert.equal(slots.length, 2);

  const footerSlot = slots.find((s) => s.slotName === 'sidebar.footer.action');
  const mainSlot = slots.find((s) => s.slotName === 'main');
  assert.ok(footerSlot);
  assert.ok(mainSlot);
  assert.equal(mainSlot.entry.meta.key, 'dsh-nsh-link');

  // Render footer action and simulate click -> selects 'dsh-nsh-link' main panel
  stateIdx = 0;
  stateValues = [];
  const tree = footerSlot.entry.component();
  const buttonNode = tree.children[0];
  assert.equal(buttonNode.type, 'button');
  buttonNode.props.onClick();
  assert.deepEqual(selectedPanels, ['dsh-nsh-link']);

  // The four tabs must be accessible even before LAN pairing starts.
  stateIdx = 0;
  stateValues = [{ enabled: false }];
  function walk(node) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (typeof node.type === 'function') {
      walk(node.type({ ...(node.props ?? {}), children: node.children }));
      return;
    }
    if (Array.isArray(node.children)) node.children.forEach(walk);
  }
  walk(mainSlot.entry.component());
  assert.ok(segmentedTabsProps, 'DevicesPage must render official SegmentedTabs');
  assert.deepEqual(
    Array.from(segmentedTabsProps.items, (i) => i.value),
    ['lan', 'iroh', 'quick', 'custom'],
  );
  assert.equal(segmentedTabsProps.size, 'sm');
  assert.equal(segmentedTabsProps.items[0].id, 'dnl-tab-lan');
  assert.equal(segmentedTabsProps.items[0].panelId, 'dnl-panel-lan');

  // Verify encodeQrRows & customTunnelUrl helpers
  assert.ok(encodeQrRows('dnsh://pair?v=1&k=test').length > 0);
  assert.equal(customTunnelUrl('tcp://example.com:9443'), 'tcp://example.com:9443');
});
