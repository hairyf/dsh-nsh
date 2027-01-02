// SPDX-License-Identifier: AGPL-3.0-only
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createInterface } from 'node:readline';
import http from 'node:http';
import net from 'node:net';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { WebSocketServer } from 'ws';
import { startIrohAcceptor } from './iroh.js';
import { wsToDuplex } from './relay.js';

const execFileAsync = promisify(execFile);

const CLOUDFLARED_VERSION = '2026.12.2';
const MAX_BINARY_BYTES = 96 * 1024 * 1024;
const CLOUDFLARED_RELEASES = {
  'win32:x64': ['windows-amd64.exe', '6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264'],
  'win32:arm64': ['windows-amd64.exe', '6957105acaf646bd45a85f651057bde93738a7124dc41d6324f8abfe530a7264'],
  'darwin:arm64': ['darwin-arm64.tgz', '9a01239dc2fbdb1af4b7ea7230db612069ae2e6a2ca4466ee70e18b04b7156e3'],
  'darwin:x64': ['darwin-amd64.tgz', 'f64432dc7b116f78f70853900cc2bb2fd8bc2d9b38acd704b23dcdce2cacfa97'],
  'linux:x64': ['linux-amd64', '758796d8fdea3c095a6899865e50a7a80b99d12d63a6e0e881ac14dcb1da51c2'],
  'linux:arm64': ['linux-arm64', '4dcab96c353485a9b7f3919c2762f2875560553469460c821a696b6f16e2d947'],
};

export function customTunnelUrl(text) {
  if (typeof text !== 'string') throw new Error('gateway/tunnel-address');
  const trimmed = text.trim();
  if (
    !trimmed ||
    trimmed.length > 512 ||
    /[?#\\\s\x00-\x1f\x7f]/u.test(trimmed)
  ) {
    throw new Error('gateway/tunnel-address');
  }
  const sep = trimmed.indexOf('://');
  if (sep < 1) throw new Error('gateway/tunnel-address');
  const rest = trimmed.slice(sep + 3);
  const authority = rest.split('/')[0] ?? '';
  if (!authority || /[@%,]/u.test(authority) || authority.endsWith(':')) {
    throw new Error('gateway/tunnel-address');
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('gateway/tunnel-address');
  }
  if (!parsed.hostname || parsed.port === '0') {
    throw new Error('gateway/tunnel-address');
  }
  if (parsed.protocol === 'tcp:') {
    if (!parsed.port || rest !== authority) throw new Error('gateway/tunnel-address');
    return parsed.href.replace(/\/$/, '');
  }
  if (parsed.protocol === 'https:') {
    parsed.protocol = 'wss:';
    return parsed.href;
  }
  if (parsed.protocol === 'wss:') {
    return parsed.href;
  }
  throw new Error('gateway/tunnel-address');
}

export function tunnelUrl(text) {
  if (typeof text !== 'string') throw new Error('gateway/tunnel-address');
  const trimmed = text.trim();
  if (trimmed.startsWith('iroh://')) {
    const rest = trimmed.slice('iroh://'.length);
    if (!/^[0-9a-fA-F]{64}$/.test(rest)) throw new Error('gateway/tunnel-address');
    return `iroh://${rest.toLowerCase()}`;
  }
  return customTunnelUrl(trimmed);
}

export function buildTunnelPairingLink(baseLink, endpoint, hints = []) {
  const url = new URL(baseLink);
  const kept = [];
  for (const [k, v] of url.searchParams.entries()) {
    if (k === 'v' || k === 'k' || k === 's' || k === 'n') kept.push([k, v]);
  }
  const next = new URL('dnsh://pair');
  for (const [k, v] of kept) next.searchParams.append(k, v);
  next.searchParams.append('t', endpoint);
  if (endpoint.startsWith('iroh://') && hints.length) next.searchParams.append('i', hints.join(','));
  return next.toString();
}

function cloudflaredRelease() {
  return CLOUDFLARED_RELEASES[`${process.platform}:${process.arch}`] ?? null;
}

function cloudflaredCacheDir(dataRoot) {
  return join(dataRoot, 'runtimes', `cloudflared-${CLOUDFLARED_VERSION}-${process.platform}-${process.arch}`);
}

function cloudflaredExecutable(dir) {
  return join(dir, process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared');
}

async function findGlobalCloudflared() {
  const cmd = process.platform === 'win32' ? 'where' : 'which';
  try {
    const { stdout } = await execFileAsync(cmd, ['cloudflared'], { timeout: 3000 });
    const first = stdout.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    if (first && existsSync(first)) return first;
  } catch {
    // Not on PATH.
  }
  return null;
}

export async function installedCloudflared(dataRoot) {
  const globalPath = await findGlobalCloudflared();
  if (globalPath) return globalPath;
  const rel = cloudflaredRelease();
  if (!rel) return null;
  const dir = cloudflaredCacheDir(dataRoot);
  const exe = cloudflaredExecutable(dir);
  const shaPath = join(dir, '.sha256');
  try {
    if (existsSync(exe) && readFileSync(shaPath, 'utf8').trim() === rel[1]) {
      return exe;
    }
  } catch {
    // Cache incomplete.
  }
  return null;
}

async function ensureCloudflared(dataRoot, signal, onStatus) {
  const existing = await installedCloudflared(dataRoot);
  if (existing) return existing;

  const rel = cloudflaredRelease();
  if (!rel) throw new Error('unsupported-platform');
  const [asset, expectedSha] = rel;
  const url = `https://github.com/cloudflare/cloudflared/releases/download/${CLOUDFLARED_VERSION}/cloudflared-${asset}`;

  onStatus({ status: 'downloading', progress: 0 });
  const response = await fetch(url, { signal });
  if (!response.ok || !response.body) {
    throw new Error('download-failed');
  }
  const total = Number(response.headers.get('content-length') || 0);
  const chunks = [];
  let loaded = 0;
  for await (const chunk of response.body) {
    if (signal.aborted) throw new Error('aborted');
    loaded += chunk.length;
    if (loaded > MAX_BINARY_BYTES) throw new Error('oversized-binary');
    chunks.push(chunk);
    if (total > 0) {
      onStatus({ status: 'downloading', progress: Math.min(100, Math.round((loaded * 100) / total)) });
    }
  }
  const bytes = Buffer.concat(chunks);

  onStatus({ status: 'verifying', progress: 100 });
  const actualSha = createHash('sha256').update(bytes).digest('hex');
  if (actualSha !== expectedSha) {
    throw new Error('checksum-mismatch');
  }

  const dir = cloudflaredCacheDir(dataRoot);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const exe = cloudflaredExecutable(dir);
  const tmp = `${exe}.${process.pid}.tmp`;

  if (asset.endsWith('.tgz')) {
    const tgzPath = join(dir, `cloudflared.${process.pid}.tgz`);
    writeFileSync(tgzPath, bytes, { mode: 0o600 });
    try {
      await execFileAsync('tar', ['-xzf', tgzPath, '-C', dir], { timeout: 30_000 });
    } finally {
      rmSync(tgzPath, { force: true });
    }
    if (!existsSync(exe)) throw new Error('missing-binary');
  } else {
    writeFileSync(tmp, bytes, { mode: 0o755 });
    renameSync(tmp, exe);
  }
  if (process.platform !== 'win32') chmodSync(exe, 0o755);
  writeFileSync(join(dir, '.sha256'), expectedSha, { mode: 0o600 });
  return exe;
}

/**
 * Loopback listener that accepts BOTH WebSocket upgrades (`wss://` via Cloudflare or HTTPS reverse
 * proxy) AND raw TCP Noise connections (`tcp://` via SSH reverse forwarding) on the same port.
 */
async function startLoopbackBridge(preferredPort, onSocket) {
  const httpServer = http.createServer((_req, res) => {
    res.writeHead(426, { 'content-type': 'text/plain' });
    res.end('Upgrade Required');
  });
  const wss = new WebSocketServer({ noServer: true, maxPayload: 128 * 1024 });
  httpServer.on('upgrade', (req, socket, head) => {
    wss.handleUpgrade(req, socket, head, (ws) => {
      onSocket(wsToDuplex(ws));
    });
  });

  const sockets = new Set();
  const tcpServer = net.createServer((socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
    function inspectProtocol() {
      if (socket.readableLength < 4) return;
      socket.off('readable', inspectProtocol);
      const first = socket.read(4);
      socket.unshift(first);
      const head = first.toString('ascii');
      if (head === 'GET ' || head === 'HEAD' || head === 'POST') {
        httpServer.emit('connection', socket);
      } else {
        onSocket(socket);
      }
      socket.resume();
    }
    socket.on('readable', inspectProtocol);
    socket.on('error', () => {});
  });

  const bind = (port) =>
    new Promise((resolve, reject) => {
      tcpServer.once('error', reject);
      tcpServer.listen(port, '127.0.0.1', () => {
        tcpServer.off('error', reject);
        resolve(tcpServer.address().port);
      });
    });

  let boundPort;
  try {
    boundPort = await bind(preferredPort || 0);
  } catch {
    boundPort = await bind(0);
  }

  return {
    port: boundPort,
    close: async () => {
      for (const client of wss.clients) {
        try { client.close(); } catch { /* ignore */ }
      }
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => tcpServer.close(() => resolve()));
    },
  };
}

export class TunnelManager extends EventEmitter {
  #dataRoot;
  #onStream;
  #loadIroh;
  #logger;
  #settingsPath;
  #customUrl = null;
  #preferredPort = 0;
  #mode = 'iroh';
  #status = 'off';
  #progress = null;
  #url = null;
  #error = null;
  #retryAt = 0;
  #bridge = null;
  #iroh = null;
  #child = null;
  #abort = null;
  #gen = 0;

  constructor({ mode, dataRoot, onStream, loadIroh, logger }) {
    super();
    this.#mode = mode;
    this.#dataRoot = dataRoot;
    this.#onStream = onStream;
    this.#loadIroh = loadIroh;
    this.#logger = logger;
    mkdirSync(dataRoot, { recursive: true, mode: 0o700 });
    if (mode !== 'custom') return;
    this.#settingsPath = join(dataRoot, 'pairing-tunnel.json');
    try {
      const saved = JSON.parse(readFileSync(this.#settingsPath, 'utf8'));
      if (typeof saved?.url === 'string') {
        try { this.#customUrl = customTunnelUrl(saved.url); } catch { /* ignore */ }
      }
      if (Number.isInteger(saved?.port) && saved.port >= 1024 && saved.port <= 65535) {
        this.#preferredPort = saved.port;
      }
    } catch {
      // No saved settings yet.
    }
  }

  #saveSettings() {
    const tmp = `${this.#settingsPath}.${process.pid}.tmp`;
    writeFileSync(
      tmp,
      JSON.stringify({ url: this.#customUrl, port: this.#bridge?.port ?? this.#preferredPort }, null, 2),
      { flag: 'wx', mode: 0o600 },
    );
    renameSync(tmp, this.#settingsPath);
  }

  #setState(patch) {
    if ('mode' in patch) this.#mode = patch.mode;
    if ('status' in patch) this.#status = patch.status;
    if ('progress' in patch) this.#progress = patch.progress;
    if ('url' in patch) this.#url = patch.url;
    if ('error' in patch) this.#error = patch.error;
    this.emit('change');
  }

  irohHints() {
    return this.#iroh?.hints() ?? [];
  }

  state() {
    return {
      mode: this.#mode,
      status: this.#status,
      progress: this.#progress,
      url: this.#url,
      error: this.#error,
      ...(this.#error === 'rate-limit' ? { retryAt: this.#retryAt } : {}),
      customUrl: this.#customUrl,
      localAddress: this.#bridge ? `127.0.0.1:${this.#bridge.port}` : null,
    };
  }

  async stop() {
    const gen = ++this.#gen;
    this.#abort?.abort();
    this.#abort = null;
    if (this.#child) {
      const child = this.#child;
      this.#child = null;
      try { child.kill(); } catch { /* ignore */ }
    }
    if (this.#iroh) {
      const iroh = this.#iroh;
      this.#iroh = null;
      await iroh.stop().catch(() => {});
    }
    if (this.#bridge) {
      const bridge = this.#bridge;
      this.#bridge = null;
      await bridge.close().catch(() => {});
    }
    if (this.#gen === gen) this.#setState({ status: 'off', progress: null, url: null, error: null });
    return this.state();
  }

  async configure({ mode, url } = {}) {
    if (mode === 'stop') return this.stop();
    if (mode !== this.#mode) {
      throw new Error('gateway/bad-request');
    }

    const normalized = mode === 'custom' ? customTunnelUrl(url) : null;
    if (this.#status !== 'off' && this.#status !== 'failed') {
      if (mode === 'custom') throw new Error('gateway/tunnel-busy');
      return this.state();
    }
    if (this.#retryAt > Date.now()) {
      this.#setState({ status: 'failed', error: 'rate-limit' });
      return this.state();
    }
    const gen = ++this.#gen;

    if (mode === 'custom') {
      this.#setState({ status: 'starting' });
      try {
        const bridge = await startLoopbackBridge(this.#preferredPort, this.#onStream);
        if (this.#gen !== gen) {
          await bridge.close();
          return this.state();
        }
        this.#bridge = bridge;
        this.#customUrl = normalized;
        this.#preferredPort = bridge.port;
        this.#saveSettings();
      } catch (error) {
        if (this.#gen === gen) await this.stop();
        throw error;
      }
      this.#setState({ mode: 'custom', status: 'ready', progress: null, url: normalized, error: null });
      return this.state();
    }

    if (mode === 'iroh') {
      this.#setState({ mode: 'iroh', status: 'starting', progress: null, url: null, error: null });
      try {
        const acceptor = await startIrohAcceptor({
          dataRoot: this.#dataRoot,
          onStream: this.#onStream,
          loadIroh: this.#loadIroh,
          logger: this.#logger,
        });
        if (this.#gen !== gen) {
          await acceptor.stop().catch(() => {});
          return this.state();
        }
        this.#iroh = acceptor;
        this.#setState({ mode: 'iroh', status: 'ready', progress: null, url: acceptor.url, error: null });
      } catch (error) {
        if (this.#gen === gen) {
          this.#setState({
            mode: 'iroh',
            status: 'failed',
            progress: null,
            url: null,
            error: error?.message || 'iroh-failed',
          });
        }
      }
      return this.state();
    }

    // mode === 'quick'
    const abort = new AbortController();
    this.#abort = abort;
    this.#setState({ mode: 'quick', status: 'starting', progress: null, url: null, error: null });
    this.#runQuickTunnel(gen, abort.signal).catch((error) => {
      if (this.#gen === gen && !abort.signal.aborted) {
        this.#abort = null;
        const bridge = this.#bridge;
        this.#bridge = null;
        void bridge?.close().catch(() => {});
        if (error.message === 'rate-limit') this.#retryAt = Date.now() + 60_000;
        const known = ['rate-limit', 'tunnel-exited', 'spawn-failed', 'download-failed',
          'checksum-mismatch', 'unsupported-platform', 'oversized-binary', 'startup-timeout'];
        this.#setState({
          mode: 'quick',
          status: 'failed',
          progress: null,
          url: null,
          error: known.includes(error.message) ? error.message : 'quick-failed',
        });
      }
    });
    return this.state();
  }

  async #runQuickTunnel(gen, signal) {
    const exe = await ensureCloudflared(this.#dataRoot, signal, (patch) => {
      if (this.#gen === gen) this.#setState({ mode: 'quick', ...patch, error: null });
    });
    if (this.#gen !== gen || signal.aborted) return;

    const bridge = await startLoopbackBridge(0, this.#onStream);
    if (this.#gen !== gen || signal.aborted) return bridge.close();
    this.#bridge = bridge;
    this.#setState({ mode: 'quick', status: 'starting', progress: null, url: null, error: null });

    // Ignore named tunnels and credentials from the desktop process.
    const work = mkdtempSync(join(tmpdir(), 'dsh-quick-'));
    try {
      const config = join(work, 'config.yml');
      writeFileSync(config, '{}\n');
      const env = { HOME: work, USERPROFILE: work };
      if (process.platform === 'win32') env.SystemRoot = process.env.SystemRoot;
      const child = spawn(
        exe,
        ['tunnel', '--no-autoupdate', '--config', config, '--url', `http://127.0.0.1:${bridge.port}`],
        { cwd: work, env, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] },
      );
      this.#child = child;
      try {
        await watchQuickTunnel(child, (url) => {
          if (this.#gen === gen && !signal.aborted) {
            this.#setState({ status: url ? 'ready' : 'starting', url });
          }
        });
      } finally {
        if (this.#child === child) this.#child = null;
      }
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }
}

// cloudflared writes the assigned URL before it establishes a usable connection.
export function watchQuickTunnel(child, onEndpoint) {
  return new Promise((_, reject) => {
    let endpoint;
    let registered = false;
    let failure = 'tunnel-exited';
    const expire = () => {
      failure = 'startup-timeout';
      child.kill();
    };
    let timer = setTimeout(expire, 60_000);
    child.once('error', () => { failure = 'spawn-failed'; });
    child.once('close', () => {
      clearTimeout(timer);
      reject(new Error(failure));
    });
    const lines = createInterface({ input: child.stderr });
    lines.on('line', (line) => {
      if (!endpoint) {
        if (/\b(?:status[ :=]+429\b|429 Too Many Requests\b)/i.test(line)) {
          failure = 'rate-limit';
          child.kill();
          return;
        }
        const match = line.match(/https:\/\/([a-z0-9-]+)\.trycloudflare\.com(?=\s|$)/);
        if (match && match[1] !== 'api') endpoint = 'wss://' + match[1] + '.trycloudflare.com/';
      }
      if (endpoint && line.includes('Registered tunnel connection')) {
        clearTimeout(timer);
        registered = true;
        onEndpoint(endpoint);
      } else if (registered && /Connection terminated|Retrying connection/.test(line)) {
        registered = false;
        timer = setTimeout(expire, 60_000);
        onEndpoint(null);
      }
    });
  });
}
