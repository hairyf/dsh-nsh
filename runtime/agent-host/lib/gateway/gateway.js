// Adapted for dsh-nsh pairing, 2026-12-25. See NOTICE.md and LICENSE.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import dgram from 'node:dgram';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import { hostname, networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { generateKey, NoiseSession } from './noise.js';
import { serveAccount } from './account.js';
import { dialRelay, normalizeRelayUrl, RelayClient, wsToDuplex } from './relay.js';
import { frame, Messages, PING, Wire } from './wire.js';

export const DISCOVERY_PORT = 47115;
const PROLOGUE = Buffer.from('dsh-go-gateway/1');
const PAIRING_MS = 5 * 60_000;
const text = (value, size) => typeof value === 'string' ? value.slice(0, size) : '';

export class GatewayError extends Error {
  constructor(code, message = code) { super(message); this.code = code; }
}

export const fingerprint = publicKey => createHash('sha256').update(publicKey).digest('hex').slice(0, 16);

const same = (a, b) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

function addressOf(entry) {
  const at = entry.lastIndexOf(':');
  return { host: entry.slice(0, at).replace(/^\[|\]$/g, ''), port: Number(entry.slice(at + 1)) };
}

/** Connect only the isolated device-status HTTP handler, never the management server. */
function tunnel(stream, socket) {
  const end = () => { stream.destroy(); socket.destroy(); };
  socket.on('error', end);
  stream.on('error', end);
  // Normal EOF leaves pipe responsible for draining queued writes before END.
  socket.on('close', () => { if (!socket.readableEnded) stream.destroy(); });
  stream.on('close', () => socket.destroy());
  stream.pipe(socket);
  socket.pipe(stream);
}

function closeUdp(udp) {
  // A failed bind may already have closed the handle.
  try { udp.close(); } catch (failure) {
    if (failure.code !== 'ERR_SOCKET_DGRAM_NOT_RUNNING') throw failure;
  }
}

const refused = failure => failure instanceof GatewayError && ['unknown', 'expired', 'version'].includes(failure.code);

/**
 * The dialling side: `identity` {privateKey, publicKey}, the host's `hostKey` (public, Buffer), tried
 * `addresses` ("ip:port"), optional `relay`/`relayToken`, and `hello` ({name, platform, pair?, kind?}).
 * Resolves `{ wire, reply, socket, path }`.
 */
export async function dialGateway({
  addresses = [], relay, relayToken, socket: givenSocket, path: givenPath,
  relayTimeoutMs = 15_000, ...options
}) {
  if (givenSocket) {
    return dialSocket(givenSocket, givenPath ?? 'lan', options);
  }
  let last;
  for (const address of addresses) {
    try { return await dial(address, options); }
    catch (failure) {
      if (refused(failure)) throw failure;
      last = failure;
    }
  }
  if (relay) {
    let socket;
    try {
      socket = await dialRelay({ relayUrl: relay, targetPublicKey: options.hostKey, auth: relayToken, timeoutMs: relayTimeoutMs });
    } catch (failure) {
      throw new GatewayError(failure.code || 'unreachable', failure.message);
    }
    return dialSocket(socket, 'relay', options);
  }
  if (last instanceof GatewayError) throw last;
  throw new GatewayError('unreachable', 'no address answered');
}

async function dial(address, { connectMs = 3000, ...options }) {
  if (address.startsWith('wss://')) {
    const ws = new WebSocket(address);
    try {
      await once(ws, 'open', { signal: AbortSignal.timeout(15000) });
      return dialSocket(wsToDuplex(ws), 'tunnel', options);
    } catch {
      ws.close();
      throw new GatewayError('unreachable');
    }
  }
  const tunneled = address.startsWith('tcp://');
  const socket = net.connect(addressOf(tunneled ? address.slice(6) : address));
  const timer = setTimeout(() => socket.destroy(new Error('timeout')), connectMs);
  try {
    await once(socket, 'connect');
  } catch (failure) {
    clearTimeout(timer);
    socket.destroy();
    throw failure;
  }
  clearTimeout(timer);
  return dialSocket(socket, tunneled ? 'tunnel' : 'lan', options);
}

async function dialSocket(socket, path, { hostKey, identity, hello, pingMs, handshakeMs = 10_000 }) {
  let timer;
  try {
    const helloBody = { v: 1, ...hello };
    const session = new NoiseSession({ initiator: true, privateKey: identity.privateKey, remotePublicKey: hostKey, prologue: PROLOGUE });
    const messages = new Messages(socket, { max: 4096 });
    const reply = await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new GatewayError('timeout', 'the handshake took too long')), handshakeMs);
      socket.once('close', () => reject(new GatewayError('closed', 'closed during the handshake')));
      socket.once('error', reject);
      messages.handler = message => {
        messages.handler = undefined; // what follows is for the wire
        try { resolve(JSON.parse(session.readHandshake(message))); } catch (failure) { reject(failure); }
      };
      socket.write(frame(session.writeHandshake(Buffer.from(JSON.stringify(helloBody)))));
    });
    if (reply.error) throw new GatewayError(reply.error);
    messages.max = 65535;
    const wire = new Wire({ socket, session, initiator: true, messages, pingMs });
    // The host takes this for a connection only once something decrypts in it, so a replayed handshake is not one.
    wire.send(PING, 0);
    return { wire, reply, socket, path };
  } catch (failure) {
    socket.destroy();
    throw failure;
  } finally { clearTimeout(timer); }
}

export function parseLink(link) {
  let url;
  try { url = new URL(link); } catch { throw new GatewayError('bad-link', 'not a pairing link'); }
  const k = url.searchParams.get('k'), s = url.searchParams.get('s'), a = url.searchParams.get('a'), r = url.searchParams.get('r');
  if (url.protocol !== 'dnsh:' || url.hostname !== 'pair' || url.searchParams.get('v') !== '1' || !k || !s || Buffer.from(k, 'base64url').length !== 32) {
    throw new GatewayError('bad-link', 'not a pairing link');
  }
  const addresses = a ? a.split(',').filter(Boolean) : [];
  const tunnel = url.searchParams.get('t');
  if (tunnel !== null) {
    if (a !== null || r !== null || url.searchParams.getAll('t').length !== 1 ||
        !/^(?:wss|tcp):\/\/[^/@\s]+/u.test(tunnel) || /[?#\\\s]/u.test(tunnel)) throw new GatewayError('bad-link');
    const target = URL.parse(tunnel);
    if (!target?.hostname || target.username || target.password || target.port === '0' ||
        (target.protocol === 'tcp:' && (!target.port || target.pathname))) throw new GatewayError('bad-link');
    addresses.push(tunnel);
  }
  let relay = null;
  if (r !== null && r !== '') {
    try { relay = normalizeRelayUrl(r); }
    catch (failure) { throw new GatewayError('bad-link', failure.message); }
  }
  if (!addresses.length && !relay) {
    throw new GatewayError('bad-link', 'not a pairing link');
  }
  return { publicKey: k, secret: s, name: url.searchParams.get('n') ?? '', addresses, relay };
}

/** Broadcast addresses of this computer's networks, and the general one. */
function broadcasts() {
  const found = new Set(['255.255.255.255']);
  for (const entry of Object.values(networkInterfaces()).flat()) {
    if (!entry || entry.family !== 'IPv4' || entry.internal) continue;
    const address = entry.address.split('.').map(Number), mask = entry.netmask.split('.').map(Number);
    found.add(address.map((part, i) => part | (~mask[i] & 255)).join('.'));
  }
  return [...found];
}

function readJson(path, fallback) {
  try { return JSON.parse(readFileSync(path, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT') return fallback;
    throw error;
  }
}

/** Written whole or not at all, readable by this person only. */
function saveJson(path, value) {
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify(value, null, 2), { flag: 'wx', mode: 0o600 });
  renameSync(temp, path);
}

export class Gateway extends EventEmitter {
  #dir;
  #identity;
  #devices = new Map(); // id -> { id, publicKey, name, platform, kind, lastSeen, addresses?, relay?, relayToken?, dial? }
  #connections = new Map(); // id -> { wire, dialed, path }
  #pending = new Set();
  #pairing = null;
  #pairTimer;
  #server;
  #udp;
  #relayClient;
  #relayEnvError = null;
  #dials = new Map(); // id -> { timer, wait }
  #watching = new Map(); // response -> cleanup fn of open `?watch` streams
  // Volatile, per-device grants. Only the owning desktop's private pipe can set these.
  #sessions = new Map();
  #account;
  #closed = false;
  #changed = false;

  constructor({ dataRoot, version, token, target, name, listen = {}, pingMs, backoff = {}, handshakeMs = 10_000, maxPending = 16, pairingMs = PAIRING_MS, renewMs = 60_000, relayConnectMs = 3000, relayTimeoutMs = 15_000, discovery = {}, logger }) {
    super();
    Object.assign(this, { version, token, target, pingMs, handshakeMs, maxPending, pairingMs, renewMs, relayConnectMs, relayTimeoutMs, logger });
    // Where a computer that was out of reach asks for the other (docs/design/desktop.md, "Finding it again").
    this.discovery = { port: DISCOVERY_PORT, targets: undefined, ...discovery };
    this.listenOptions = { host: '0.0.0.0', port: 0, discoveryPort: DISCOVERY_PORT, ...listen };
    this.backoff = { min: 1000, max: 60_000, ...backoff };
    this.#dir = join(dataRoot, 'gateway');
    mkdirSync(this.#dir, { recursive: true, mode: 0o700 });
    const file = join(this.#dir, 'identity.json');
    let identity = readJson(file, undefined);
    if (identity === undefined) {
      const { privateKey, publicKey } = generateKey();
      identity = { v: 1, privateKey: privateKey.toString('base64url'), publicKey: publicKey.toString('base64url'), name: name ?? hostname().replace(/\.local$/i, ''), port: 0 };
      saveJson(file, identity);
    } else if (!identity?.privateKey || !identity.publicKey) {
      throw new GatewayError('invalid-identity');
    }
    if (identity.relay?.token) identity.relay = { url: identity.relay.url, enabled: false, token: null };
    this.#identity = identity;
    this.key = { privateKey: Buffer.from(identity.privateKey, 'base64url'), publicKey: Buffer.from(identity.publicKey, 'base64url') };
    this.id = fingerprint(this.key.publicKey);
    if (name && name !== identity.name) this.rename(name);
    for (const { relayToken, ...device } of readJson(join(this.#dir, 'devices.json'), [])) this.#devices.set(device.id, device);
    this.#sync();
    for (const device of this.#devices.values()) if (device.dial) this.#redial(device, 0);
  }

  get name() { return this.#identity.name; }

  // ── what is persisted ──────────────────────────────────────────────────────

  #saveIdentity() {
    // Relay credentials are deliberately confined to this process.
    const { relay, ...identity } = this.#identity;
    saveJson(join(this.#dir, 'identity.json'), {
      ...identity, relay: relay && { ...relay, enabled: relay.enabled && !relay.token, token: null },
    });
  }
  #saveDevices() {
    saveJson(join(this.#dir, 'devices.json'), [...this.#devices.values()].filter(device => !device.account).map(({ relayToken, ...device }) => device));
  }

  #changedSoon() {
    if (this.#changed) return;
    this.#changed = true;
    queueMicrotask(() => { this.#changed = false; this.emit('change'); });
  }

  // ── state ──────────────────────────────────────────────────────────────────

  addresses() {
    const port = this.#server?.address()?.port;
    if (!port) return [];
    const { host } = this.listenOptions;
    if (host !== '0.0.0.0' && host !== '::') return [`${host}:${port}`];
    const found = Object.values(networkInterfaces()).flat().filter(entry => entry && entry.family === 'IPv4' && !entry.internal).map(entry => `${entry.address}:${port}`);
    return found.length ? found : [`127.0.0.1:${port}`];
  }

  #relayConfig() {
    const saved = this.#identity.relay;
    let enabled = Boolean(saved?.enabled);
    let url = null;
    this.#relayEnvError = null;
    const token = typeof saved?.token === 'string' && saved.token ? saved.token : null;
    if (typeof saved?.url === 'string' && saved.url) {
      try { url = normalizeRelayUrl(saved.url); }
      catch (failure) { enabled = false; this.#relayEnvError = failure.message; }
    }
    return { enabled: Boolean(enabled && url), url, token };
  }

  #relayState() {
    const cfg = this.#relayConfig();
    return {
      enabled: cfg.enabled,
      url: cfg.url,
      hasToken: Boolean(cfg.token),
      status: this.#relayClient?.status ?? (this.#relayEnvError ? 'error' : 'off'),
      error: this.#relayClient?.lastError ?? this.#relayEnvError ?? null,
    };
  }

  state() {
    const addresses = this.addresses(), pairing = this.#pairing;
    return {
      v: 1, id: this.id, name: this.name, listening: this.#server?.listening ?? false, port: this.#server?.address()?.port ?? null, addresses, firewall: null,
      relay: this.#relayState(),
      pairing: pairing?.link && pairing.expires > Date.now() ? { link: this.#buildPairingLink(pairing.secret, addresses), expires: pairing.expires } : null,
      devices: [...this.#devices.values()].map(({ id, name, platform, kind, lastSeen }) => {
        const connection = this.#connections.get(id);
        const online = connection !== undefined;
        return { id, name, platform, kind, online, sessionAccess: this.#sessions.has(id), path: connection?.path ?? null, lastSeen: online ? Date.now() : lastSeen ?? null };
      }),
    };
  }

  // ── the listener ───────────────────────────────────────────────────────────

  /** Listening (and maintaining relay control socket if enabled) exactly while a pairing is open or a device is paired. */
  #sync() {
    const wanted = !this.#closed && (this.#pairing !== null || [...this.#devices.values()].some(device => !device.account));
    if (wanted && !this.#server) this.#listen();
    else if (wanted && this.#server.listening && !this.#udp) this.#discover(this.#server.address().port);
    else if (!wanted && this.#server) this.#unlisten();
    this.#syncRelay(wanted);
  }

  #syncRelay(wanted) {
    const cfg = this.#relayConfig();
    const wantRelay = wanted && cfg.enabled && Boolean(cfg.url);
    if (!wantRelay) {
      if (this.#relayClient) {
        this.#relayClient.stop();
        this.#relayClient = undefined;
        this.#changedSoon();
      }
      return;
    }
    if (this.#relayClient && this.#relayClient.url === cfg.url && this.#relayClient.token === cfg.token) {
      return;
    }
    this.#relayClient?.stop();
    const client = this.#relayClient = new RelayClient({
      url: cfg.url,
      token: cfg.token,
      key: this.key,
      backoff: this.backoff,
      maxPending: this.maxPending,
      logger: this.logger,
      onStream: duplex => this.#accept(duplex, { path: 'relay' }),
    });
    client.on('status', () => {
      if (this.#relayClient === client) this.#changedSoon();
    });
    client.start();
  }

  #listen() {
    const server = this.#server = net.createServer(socket => this.#accept(socket, { path: 'lan' }));
    const { host, port } = this.listenOptions;
    const bind = at => server.listen(at, host);
    // The port of last time, unless something else took it.
    let again = Boolean(this.#identity.port);
    server.on('error', failure => {
      if (this.#server !== server) return;
      if (again && (failure.code === 'EADDRINUSE' || failure.code === 'EACCES')) {
        again = false;
        bind(port);
        return;
      }
      this.#unlisten();
      this.#changedSoon();
    });
    server.once('listening', () => {
      if (this.#server !== server) return server.close();
      const bound = server.address().port;
      if (bound !== this.#identity.port) { this.#identity.port = bound; this.#saveIdentity(); }
      this.#discover(bound);
      this.#changedSoon();
    });
    bind(this.#identity.port || port);
  }

  #unlisten() {
    this.#server.close();
    this.#server = undefined;
    for (const socket of this.#pending) socket.destroy();
    if (this.#udp) {
      closeUdp(this.#udp);
      this.#udp = undefined;
    }
  }

  #discover(port) {
    const { discoveryPort, host } = this.listenOptions;
    if (discoveryPort === null || discoveryPort === undefined) return;
    const udp = this.#udp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    udp.on('error', () => {
      if (this.#udp !== udp) return;
      this.#udp = undefined;
      closeUdp(udp);
    });
    udp.on('message', (message, from) => {
      if (message.length > 256) return;
      let find;
      try { find = JSON.parse(message).find; } catch { return; }
      if (find === this.id) udp.send(JSON.stringify({ dnsh: 1, here: this.id, port }), from.port, from.address);
    });
    udp.bind(discoveryPort, host === '::' ? '0.0.0.0' : host);
  }

  // ── pairing & relay ────────────────────────────────────────────────────────

  #buildPairingLink(secret, addresses = this.addresses()) {
    const cfg = this.#relayConfig();
    let query = `v=1&k=${this.#identity.publicKey}&s=${secret}&n=${encodeURIComponent(this.name)}&a=${addresses.join(',')}`;
    if (cfg.enabled && cfg.url) query += `&r=${encodeURIComponent(cfg.url)}`;
    return `dnsh://pair?${query}`;
  }

  configureRelay({ enabled, url, token } = {}) {
    const cur = this.#relayConfig();
    const saved = this.#identity.relay ?? { enabled: false, url: null, token: null };
    const prevUrl = cur.url;
    let nextUrl = prevUrl;
    if (url !== undefined) {
      if (url === null || url === '') nextUrl = null;
      else {
        try { nextUrl = normalizeRelayUrl(url); }
        catch (failure) { throw new GatewayError('bad-request', failure.message); }
      }
    }
    const urlChangedOrCleared = nextUrl !== prevUrl || !nextUrl;
    let nextToken = saved.token ?? null;
    if (token !== undefined) {
      if (token === null || token === '') nextToken = null;
      else if (typeof token === 'string') nextToken = token;
      else throw new GatewayError('bad-request', 'relay token must be a string');
    } else if (urlChangedOrCleared) {
      // Never carry a relay token across relay servers or leave it dangling after clearing the URL.
      nextToken = null;
    }
    let nextEnabled;
    if (enabled !== undefined) {
      if (typeof enabled !== 'boolean') throw new GatewayError('bad-request', 'enabled must be a boolean');
      if (enabled && !nextUrl) throw new GatewayError('bad-request', 'relay url is required');
      nextEnabled = enabled;
    } else {
      nextEnabled = nextUrl ? cur.enabled : false;
    }
    this.#identity.relay = { enabled: nextEnabled, url: nextUrl, token: nextToken };
    this.#saveIdentity();
    if (this.#pairing?.link) this.#pairing.link = this.#buildPairingLink(this.#pairing.secret);
    this.#sync();
    this.#changedSoon();
    return this.state();
  }

  async pair(renew = false) {
    if (!renew && this.#pairing && this.#pairing.expires - Date.now() > this.renewMs) {
      this.#sync();
      await Promise.all([
        this.#whenListening(),
        this.#relayClient ? this.#relayClient.waitConnected(this.relayConnectMs) : Promise.resolve(),
      ]);
      if (this.#pairing) {
        const updated = this.#buildPairingLink(this.#pairing.secret);
        if (updated !== this.#pairing.link) {
          this.#pairing.link = updated;
          this.#changedSoon();
        }
      }
      return this.state();
    }
    const secret = randomBytes(16).toString('base64url');
    const expires = Date.now() + this.pairingMs;
    this.#pairing = { secret, expires, link: undefined };
    clearTimeout(this.#pairTimer);
    this.#pairTimer = setTimeout(() => this.cancel(), this.pairingMs);
    this.#pairTimer.unref();
    this.#sync();
    await Promise.all([
      this.#whenListening(),
      this.#relayClient ? this.#relayClient.waitConnected(this.relayConnectMs) : Promise.resolve(),
    ]);
    if (this.#pairing?.secret !== secret) return this.state();
    this.#pairing.link = this.#buildPairingLink(secret);
    this.#changedSoon();
    return this.state();
  }

  #whenListening() {
    const server = this.#server;
    if (!server || server.listening) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const done = () => {
        server.off('listening', done);
        server.off('close', done);
        if (server.listening || !this.#pairing) return resolve();
        this.cancel();
        reject(new GatewayError('unreachable'));
      };
      server.once('listening', done);
      server.once('close', done);
    });
  }

  cancel() {
    clearTimeout(this.#pairTimer);
    this.#pairing = null;
    this.#sync();
    this.#changedSoon();
    return this.state();
  }

  /** The one-time secret, if `given` is it and it is still good; consumed either way it is right. */
  #takeSecret(given) {
    const pairing = this.#pairing;
    if (!pairing || pairing.expires <= Date.now() || typeof given !== 'string' || !same(given, pairing.secret)) return false;
    clearTimeout(this.#pairTimer);
    this.#pairing = null;
    this.#changedSoon();
    return true;
  }

  // ── devices ────────────────────────────────────────────────────────────────

  #add(device) {
    this.#devices.set(device.id, device);
    this.#saveDevices();
    this.#sync();
    this.#changedSoon();
  }

  setSession(id, target) {
    const device = this.#devices.get(id);
    if (!device || device.kind !== 'app') throw new GatewayError('not-found');
    if (target === null) this.#sessions.delete(id);
    else {
      if (!Number.isInteger(target.port) || target.port < 1 || target.port > 65535 ||
          typeof target.token !== 'string' || !target.token) throw new GatewayError('bad-request');
      this.#sessions.set(id, { port: target.port, token: target.token, key: device.publicKey });
    }
    this.#closeDevice(id, 'access-changed');
    this.#changedSoon();
  }

  clearSessions() {
    for (const id of [...this.#sessions.keys()]) this.setSession(id, null);
  }

  #closeDevice(id, reason) {
    const connection = this.#connections.get(id);
    if (!connection) return;
    // A relay multiplexes clients on one WebSocket. End only this Noise wire.
    if (this.#devices.get(id)?.account) connection.wire.send(7, 0);
    connection.wire.close(reason);
  }

  remove(id) {
    const device = this.#devices.get(id);
    if (!device) throw new GatewayError('not-found', 'no such device');
    this.#sessions.delete(id);
    this.#closeDevice(id, 'removed');
    this.#devices.delete(id);
    this.#saveDevices();
    const dial = this.#dials.get(id);
    if (dial) { clearTimeout(dial.timer); this.#dials.delete(id); }
    this.#sync();
    this.#changedSoon();
    return this.state();
  }

  rename(name) {
    const clean = text(name, 64).trim();
    if (!clean) throw new GatewayError('bad-request', 'a name is needed');
    this.#identity.name = clean;
    this.#saveIdentity();
    this.#changedSoon();
    return this.state();
  }

  // ── the host side of a connection ──────────────────────────────────────────

  acceptTunnel(socket) {
    this.#accept(socket, { path: 'tunnel' });
  }

  setAccount(config) {
    if (config && config.deviceId === this.#account?.deviceId && config.server === this.#account.config.server) {
      this.#account.config.accessToken = config.accessToken;
      return;
    }
    this.#account?.stop();
    this.#account = undefined;
    for (const device of this.#devices.values()) {
      if (device.account) this.remove(device.id);
    }
    if (!config) return;
    const privateKey = Buffer.from(config.privateKey, 'base64url');
    const account = { privateKey, deviceId: config.deviceId, config };
    account.stop = serveAccount(config, (socket, peer) => this.#accept(socket, { path: 'relay', account, peer }));
    this.#account = account;
  }

  #accept(socket, { path = 'lan', account, peer } = {}) {
    socket.on('error', () => {});
    if (this.#pending.size >= this.maxPending) return void socket.destroy();
    this.#pending.add(socket);
    socket.once('close', () => { clearTimeout(timer); this.#pending.delete(socket); });
    // Until the first message that decrypts: a stranger that keeps its side open is dropped too.
    const timer = setTimeout(() => socket.destroy(), this.handshakeMs);
    const prologue = peer ? Buffer.from('dsh-nsh-remote/1:' + peer.connectionId) : PROLOGUE;
    const session = new NoiseSession({ initiator: false, privateKey: account?.privateKey ?? this.key.privateKey, prologue });
    const messages = new Messages(socket, { max: 1024 });
    messages.handler = message => {
      messages.handler = undefined;
      let hello;
      try { hello = JSON.parse(session.readHandshake(message)); } catch { return socket.destroy(); }
      if (!hello || typeof hello !== 'object') return socket.destroy();
      if (peer && (account !== this.#account || session.remoteStatic.toString('base64url') !== peer.clientIdentityKey)) return socket.destroy();
      const reply = this.#admit(session.remoteStatic, hello, account);
      const deflate = !!reply.device && hello.acceptData === 'deflate-raw';
      if (deflate) reply.body.sendData = 'deflate-raw';
      const sealed = frame(session.writeHandshake(Buffer.from(JSON.stringify(reply.body))));
      if (!reply.device) {
        messages.handler = () => {}; // nothing more is wanted from it
        return void socket.end(sealed);
      }
      socket.write(sealed);
      messages.handler = first => {
        let plain;
        try { plain = session.decrypt(first); } catch { return socket.destroy(); }
        if (this.#devices.get(reply.device.id) !== reply.device) return socket.destroy(); // removed meanwhile
        clearTimeout(timer);
        this.#pending.delete(socket);
        messages.max = 65535; // the limit was for strangers
        const wire = new Wire({ socket, session, initiator: false, messages, pingMs: this.pingMs, autostart: false, deflate });
        if (this.#adopt(reply.device, wire, false, path)) wire.run(plain);
      };
    };
  }

  /** Who this is: a known device, or one that holds the pairing secret; otherwise why not. */
  #admit(publicKey, hello, account) {
    if (hello.v !== 1) return { body: { v: 1, error: 'version' } };
    const id = fingerprint(publicKey);
    let device = this.#devices.get(id);
    if (device && device.account !== account) return { body: { v: 1, error: 'unknown' } };
    if (device && device.publicKey !== publicKey.toString('base64url')) return { body: { v: 1, error: 'unknown' } };
    // A known device that pairs again (two computers joining each other) uses the secret up too.
    const paired = !account && hello.pair !== undefined && this.#takeSecret(hello.pair);
    if (!device && account) {
      device = { id, account, publicKey: publicKey.toString('base64url'), name: 'DSH Remote · ' + (text(hello.name, 64) || 'device'), platform: text(hello.platform, 32), kind: 'app', lastSeen: Date.now() };
      this.#add(device);
    }
    if (!device) {
      if (hello.pair === undefined) return { body: { v: 1, error: 'unknown' } };
      if (!paired) return { body: { v: 1, error: 'expired' } };
      device = { id, publicKey: publicKey.toString('base64url'), name: text(hello.name, 64) || 'device', platform: text(hello.platform, 32), kind: hello.kind === 'computer' ? 'computer' : 'app', lastSeen: Date.now() };
      this.#add(device);
    }
    const body = { v: 1, name: this.name, id: this.id, platform: process.platform, version: this.version, token: this.token() };
    // The grant travels only inside this authenticated peer's encrypted reply.
    const grant = this.#sessions.get(id);
    if (grant && grant.key === device.publicKey) body.sessionToken = grant.token;
    else body.sessionApprovalRequired = true;
    return { device, body };
  }

  /**
   * Takes a connection that passed the handshake. A device has one: a new connection of the same one
   * replaces it, direct paths (`lan`) beat `relay`, and when two computers dialled each other
   * on the same tier the one dialled by the smaller key stays, on both ends.
   */
  #adopt(device, wire, dialed, path = 'lan') {
    const held = this.#connections.get(device.id);
    if (held) {
      const direct = p => p === 'lan';
      let keepNew;
      if (held.path === 'relay' && direct(path)) {
        keepNew = true;
      } else if (direct(held.path) && path === 'relay' && held.dialed !== dialed) {
        keepNew = false;
      } else {
        const theirs = Buffer.from(device.publicKey, 'base64url'), dialer = byUs => byUs ? this.key.publicKey : theirs;
        keepNew = held.dialed === dialed || Buffer.compare(dialer(dialed), dialer(held.dialed)) < 0;
      }
      if (!keepNew) { wire.close('duplicate'); return false; }
    }
    const conn = { wire, dialed, path };
    // Swap map entry before closing the replaced wire so its synchronous close event never clears
    // the new connection or triggers a spurious #redial.
    this.#connections.set(device.id, conn);
    const dial = this.#dials.get(device.id);
    if (dial) { clearTimeout(dial.timer); this.#dials.delete(device.id); }
    if (held) held.wire.close('replaced');
    wire.on('stream', stream => this.#serve(stream, device, wire));
    wire.on('close', reason => {
      if (reason === 'replaced' || this.#connections.get(device.id)?.wire !== wire) return;
      this.#connections.delete(device.id);
      if (this.#devices.has(device.id)) {
        device.lastSeen = Date.now();
        this.#saveDevices();
        if (device.dial) this.#redial(device, this.backoff.min);
      }
      this.#changedSoon();
    });
    device.lastSeen = Date.now();
    this.#saveDevices();
    this.#changedSoon();
    return true;
  }

  // ── what a device asks for ─────────────────────────────────────────────────

  #serve(stream, device, wire) {
    const grant = this.#sessions.get(device.id);
    if (stream.service === 'dsh' && grant && grant.key === device.publicKey &&
        this.#connections.get(device.id)?.wire === wire && this.#devices.get(device.id) === device) {
      return tunnel(stream, net.connect({ host: '127.0.0.1', port: grant.port }));
    }
    if (stream.service === 'agents') {
      const { host, port } = this.target();
      return tunnel(stream, net.connect({ host, port }));
    }
    stream.destroy(new Error('no such service'));
  }

  // ── another computer ───────────────────────────────────────────────────────

  async join(link, { relayToken } = {}) {
    const { publicKey, secret, name, addresses, relay } = parseLink(link);
    const hostKey = Buffer.from(publicKey, 'base64url');
    const cfg = this.#relayConfig();
    const effectiveToken = relayToken !== undefined
      ? (typeof relayToken === 'string' && relayToken ? relayToken : undefined)
      : (relay && cfg.url === relay ? cfg.token ?? undefined : undefined);
    const { wire, reply, path } = await dialGateway({
      addresses,
      relay,
      relayToken: effectiveToken,
      hostKey,
      identity: this.key,
      pingMs: this.pingMs,
      handshakeMs: this.handshakeMs,
      relayTimeoutMs: this.relayTimeoutMs,
      hello: { name: this.name, platform: process.platform, kind: 'computer', pair: secret },
    });
    const id = fingerprint(hostKey);
    const device = this.#devices.get(id) ?? { id, publicKey };
    Object.assign(device, {
      name: text(reply.name, 64) || name || 'computer',
      platform: text(reply.platform, 32),
      kind: 'computer',
      addresses,
      dial: true,
      lastSeen: Date.now(),
    });
    if (relay) device.relay = relay;
    else delete device.relay;
    if (relay && typeof relayToken === 'string' && relayToken) device.relayToken = relayToken;
    else delete device.relayToken;
    this.#add(device);
    this.#adopt(device, wire, true, path);
    return this.state();
  }

  #redial(device, wait) {
    const dial = this.#dials.get(device.id) ?? { wait: this.backoff.min };
    this.#dials.set(device.id, dial);
    clearTimeout(dial.timer);
    dial.wait = wait || dial.wait;
    dial.timer = setTimeout(async () => {
      if (this.#closed || !this.#devices.has(device.id) || this.#connections.has(device.id)) return;
      const hostKey = Buffer.from(device.publicKey, 'base64url');
      const hello = { name: this.name, platform: process.platform, kind: 'computer' };
      const addresses = Array.isArray(device.addresses) ? device.addresses : [];
      const relay = device.relay ?? null;
      const cfg = this.#relayConfig();
      const relayToken = device.relayToken ?? (relay && cfg.url === relay ? cfg.token ?? undefined : undefined);
      const connectLan = list => dialGateway({ hello,
        addresses: list, hostKey, identity: this.key, pingMs: this.pingMs, handshakeMs: this.handshakeMs,
      });
      const connectRelay = () => dialGateway({ hello,
        addresses: [], relay, relayToken, hostKey, identity: this.key, pingMs: this.pingMs, handshakeMs: this.handshakeMs, relayTimeoutMs: this.relayTimeoutMs,
      });
      try {
        let result;
        if (addresses.length) {
          try { result = await connectLan(addresses); } catch (failure) {
            if (refused(failure) || addresses.some(address => address.includes('://'))) throw failure;
            // Its address may have changed: ask the network, and believe the answer once the handshake there works.
            const found = (await this.#find(device)).filter(address => !addresses.includes(address));
            if (found.length && !this.#closed && this.#devices.has(device.id)) {
              try {
                result = await connectLan(found);
                device.addresses = [...found, ...addresses].slice(0, 4);
                this.#saveDevices();
              } catch (lanFailure) {
                if (!relay || refused(lanFailure)) throw lanFailure;
              }
            }
            if (!result) {
              if (!relay || this.#closed || !this.#devices.has(device.id)) throw failure;
              result = await connectRelay();
            }
          }
        } else if (relay) {
          result = await connectRelay();
        } else {
          throw new GatewayError('unreachable', 'no address answered');
        }
        const { wire, path } = result;
        dial.wait = this.backoff.min;
        if (this.#closed || !this.#devices.has(device.id)) return wire.close('gone');
        this.#adopt(device, wire, true, path);
      } catch (failure) {
        if (failure.code === 'unknown' && this.#devices.has(device.id)) return void this.remove(device.id); // the other side removed this computer
        dial.wait = Math.min(dial.wait * 2, this.backoff.max);
        if (!this.#closed && this.#devices.has(device.id)) this.#redial(device, dial.wait);
      }
    }, wait).unref();
  }

  /** The addresses at which a computer with this key says it is: asked of the whole network, UDP 47115. */
  #find(device) {
    const { port, targets = broadcasts() } = this.discovery;
    return new Promise(resolve => {
      const udp = dgram.createSocket('udp4'), found = new Set();
      const finish = () => {
        if (!timer) return;
        clearTimeout(timer);
        timer = undefined;
        closeUdp(udp);
        resolve([...found]);
      };
      let timer = setTimeout(finish, 800);
      udp.on('error', finish);
      udp.on('message', (message, from) => {
        try {
          const answer = JSON.parse(message);
          if (answer.here === device.id && Number.isInteger(answer.port)) found.add(`${from.address}:${answer.port}`);
        } catch { /* not an answer */ }
      });
      udp.bind(0, () => {
        if (!timer) return;
        udp.setBroadcast(true);
        const question = JSON.stringify({ dnsh: 1, find: device.id });
        for (const target of targets) udp.send(question, port, target, () => {});
      });
    });
  }

  // ── HTTP ───────────────────────────────────────────────────────────────────

  /** `/dsh-go/v1/gateway`; `io`: { send, readJson, error } of server.js. */
  async handle(req, res, url, { send, readJson, error }) {
    if (req.method === 'GET') {
      if (!url.searchParams.has('watch')) return send(res, 200, this.state());
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      const push = () => { if (!res.writableEnded && !res.destroyed) res.write(`data: ${JSON.stringify(this.state())}\n\n`); };
      const beat = setInterval(() => { if (!res.writableEnded && !res.destroyed) res.write(': \n\n'); }, 15_000);
      const done = () => { clearInterval(beat); this.off('change', push); this.#watching.delete(res); };
      this.on('change', push);
      this.#watching.set(res, done);
      res.on('close', done);
      return push();
    }
    if (req.method !== 'POST') return error(res, 405, 'method-not-allowed', 'method not allowed');
    const { action, link, name, id, enabled, url: relayUrl, token, relayToken, renew } = await readJson(req);
    try {
      if (action === 'pair') return send(res, 200, await this.pair(renew === true));
      if (action === 'cancel') return send(res, 200, this.cancel());
      if (action === 'join') return send(res, 200, await this.join(link, { relayToken }));
      if (action === 'rename') return send(res, 200, this.rename(name));
      if (action === 'remove') return send(res, 200, this.remove(id));
      if (action === 'relay') return send(res, 200, this.configureRelay({ enabled, url: relayUrl, token }));
    } catch (failure) {
      if (failure instanceof GatewayError) return error(res, failure.code === 'not-found' ? 404 : failure.code === 'bad-request' || failure.code === 'bad-link' ? 400 : 502, failure.code, failure.message);
      throw failure;
    }
    return error(res, 400, 'bad-request', 'action must be pair, cancel, join, rename, remove or relay');
  }

  close() {
    this.#closed = true;
    this.#account?.stop();
    clearTimeout(this.#pairTimer);
    for (const { timer } of this.#dials.values()) clearTimeout(timer);
    for (const { wire } of this.#connections.values()) wire.close('closing');
    // A watcher left open would keep the host's HTTP server from closing.
    for (const [res, done] of [...this.#watching]) { done(); res.end(); }
    this.#sync();
  }
}
