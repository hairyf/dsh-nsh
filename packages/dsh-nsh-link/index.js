// SPDX-License-Identifier: AGPL-3.0-only
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import QRCode from 'qrcode';
import { resolveDshTarget, startDeviceStatusServer } from './lib/dsh-target.js';
import { Gateway, GatewayError } from './lib/gateway.js';
import { buildTunnelPairingLink, TunnelManager } from './lib/tunnel.js';

export const name = 'dsh-nsh-link';
export const inject = {
  required: ['webServer'],
  optional: ['connection'],
};

const ROUTE_PREFIX = '/dsh-nsh-link';
const VERSION = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;

function isOwnerPeer(peer) {
  if (peer === undefined) return true;
  if (!peer || typeof peer !== 'object') return false;
  if (peer.signal?.aborted === true) return false;
  const principal = peer.principal;
  if (typeof principal === 'string') return principal === 'owner';
  if (principal && typeof principal === 'object') return principal.kind === 'owner';
  return false;
}

export function encodeQrRows(text) {
  const qr = QRCode.create(text, { errorCorrectionLevel: 'M' });
  const size = qr.modules.size;
  const rows = [];
  for (let y = 0; y < size; y++) {
    let row = '';
    for (let x = 0; x < size; x++) {
      row += qr.modules.get(y, x) ? '1' : '0';
    }
    rows.push(row);
  }
  return rows;
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 8192) throw new GatewayError('bad-request', 'payload too large');
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    throw new GatewayError('bad-request', 'invalid json');
  }
}

function readSettings(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return { enabled: false };
  }
}

function writeSettings(file, value) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2), { flag: 'wx', mode: 0o600 });
  renameSync(tmp, file);
}

export function createLinkController({ ctx, dataRoot, loadIroh, listen, logger } = {}) {
  const root = dataRoot ?? process.env.DSH_NSH_LINK_DATA_ROOT ?? join(homedir(), '.dsh-nsh', 'dsh-nsh-link');
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const settingsFile = join(root, 'settings.json');
  let settings = readSettings(settingsFile);

  let gateway = null;
  let tunnel = null;
  let statusServer = null;
  const agentsToken = randomBytes(24).toString('base64url');

  async function ensureStarted() {
    if (gateway) return gateway;
    if (!statusServer) {
      statusServer = await startDeviceStatusServer({ token: agentsToken, version: VERSION });
    }
    gateway = new Gateway({
      dataRoot: root,
      version: VERSION,
      token: () => agentsToken,
      target: () => ({ host: statusServer.host, port: statusServer.port }),
      listen,
      logger,
    });
    tunnel = new TunnelManager({
      dataRoot: root,
      onStream: (socket) => gateway?.acceptTunnel(socket),
      loadIroh,
      logger,
    });
    if (!settings.enabled) {
      settings = { ...settings, enabled: true };
      writeSettings(settingsFile, settings);
    }
    return gateway;
  }

  async function stopAll({ persistDisabled = false } = {}) {
    if (tunnel) {
      const current = tunnel;
      tunnel = null;
      await current.stop().catch(() => {});
    }
    if (gateway) {
      const current = gateway;
      gateway = null;
      current.close();
    }
    if (statusServer) {
      const current = statusServer;
      statusServer = null;
      await current.close().catch(() => {});
    }
    if (persistDisabled) {
      settings = { ...settings, enabled: false };
      writeSettings(settingsFile, settings);
    }
  }

  function snapshot() {
    const dshTarget = resolveDshTarget(ctx);
    if (!gateway) {
      return {
        v: 1,
        enabled: false,
        dshTargetReady: Boolean(dshTarget),
        gateway: null,
        pairing: null,
        tunnel: {
          mode: 'iroh',
          status: 'off',
          progress: null,
          url: null,
          error: null,
          customUrl: null,
          localAddress: null,
        },
        tunnelPairing: null,
      };
    }

    const gw = gateway.state();
    const tun = tunnel.state();
    let pairing = null;
    if (gw.pairing?.link && gw.pairing.expires > Date.now()) {
      pairing = {
        link: gw.pairing.link,
        expires: gw.pairing.expires,
        qrRows: encodeQrRows(gw.pairing.link),
      };
    }

    let tunnelPairing = null;
    if (pairing && tun.status === 'ready' && tun.url) {
      const tLink = buildTunnelPairingLink(pairing.link, tun.url, tunnel.irohHints());
      tunnelPairing = {
        link: tLink,
        expires: pairing.expires,
        qrRows: encodeQrRows(tLink),
      };
    }

    return {
      v: 1,
      enabled: true,
      dshTargetReady: Boolean(dshTarget),
      gateway: {
        id: gw.id,
        name: gw.name,
        listening: gw.listening,
        port: gw.port,
        addresses: gw.addresses,
        relay: gw.relay,
        devices: gw.devices.map((d) => ({
          id: d.id,
          name: d.name,
          platform: d.platform,
          computer: d.kind === 'computer',
          online: d.online,
          sessionAccess: d.sessionAccess,
          path: d.path,
          lastSeen: d.lastSeen,
        })),
      },
      pairing,
      tunnel: tun,
      tunnelPairing,
    };
  }

  async function handleAction(body) {
    const action = body?.action;
    if (action === 'start') {
      const gw = await ensureStarted();
      await gw.pair(false);
      return snapshot();
    }
    if (action === 'stop') {
      await stopAll({ persistDisabled: true });
      return snapshot();
    }

    const gw = await ensureStarted();
    switch (action) {
      case 'pair':
        await gw.pair(body.renew === true);
        return snapshot();
      case 'cancel':
        gw.cancel();
        return snapshot();
      case 'rename':
        gw.rename(body.name);
        return snapshot();
      case 'remove':
        gw.remove(body.id);
        return snapshot();
      case 'join':
        await gw.join(body.link, { relayToken: body.relayToken });
        return snapshot();
      case 'relay':
        gw.configureRelay({ enabled: body.enabled, url: body.url, token: body.token });
        return snapshot();
      case 'approve': {
        const target = resolveDshTarget(ctx);
        if (!target) throw new GatewayError('dsh-unavailable', 'official DSH target unavailable');
        gw.setSession(body.id, target);
        return snapshot();
      }
      case 'revoke':
        gw.setSession(body.id, null);
        return snapshot();
      case 'tunnel':
        await tunnel.configure({ mode: body.mode, url: body.url });
        if (body.mode !== 'stop' && !gw.state().pairing) {
          await gw.pair(false);
        }
        return snapshot();
      default:
        throw new GatewayError('bad-request', 'unknown action');
    }
  }

  async function init() {
    if (settings.enabled) {
      await ensureStarted();
    }
  }

  return {
    init,
    snapshot,
    handleAction,
    stopAll,
  };
}

export function apply(ctx, config = {}) {
  const controller = createLinkController({
    ctx,
    dataRoot: config.dataRoot,
    loadIroh: config.loadIroh,
    listen: config.listen,
    logger: ctx.logger?.('dsh-nsh-link'),
  });

  controller.init().catch((error) => {
    ctx.logger?.('dsh-nsh-link')?.warn?.(`failed to auto-start gateway: ${error?.message ?? error}`);
  });

  const disposeRoute = ctx.webServer.register({
    kind: 'prefix',
    path: ROUTE_PREFIX,
    auth: 'required',
    async handler(req, res, peer) {
      if (!isOwnerPeer(peer)) {
        return sendJson(res, 403, { error: { code: 'forbidden' } });
      }
      const url = new URL(req.url || '/', 'http://127.0.0.1');
      const subpath = url.pathname.startsWith(ROUTE_PREFIX)
        ? url.pathname.slice(ROUTE_PREFIX.length) || '/'
        : url.pathname;
      try {
        if (req.method === 'GET' && (subpath === '/status' || subpath === '/')) {
          return sendJson(res, 200, controller.snapshot());
        }
        if (req.method === 'POST' && subpath === '/action') {
          const body = await readBody(req);
          const next = await controller.handleAction(body);
          return sendJson(res, 200, next);
        }
        return sendJson(res, 404, { error: { code: 'not-found' } });
      } catch (failure) {
        const code = failure instanceof GatewayError ? failure.code : failure?.message || 'internal-error';
        const status = code === 'not-found'
          ? 404
          : code === 'bad-request' || code === 'bad-link' || code === 'gateway/tunnel-address'
            ? 400
            : code === 'dsh-unavailable'
              ? 503
              : 500;
        return sendJson(res, status, { error: { code } });
      }
    },
  });

  ctx.on('dispose', () => {
    if (typeof disposeRoute === 'function') disposeRoute();
    controller.stopAll({ persistDisabled: false }).catch(() => {});
  });
}
