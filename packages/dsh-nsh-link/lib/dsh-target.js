// SPDX-License-Identifier: AGPL-3.0-only
import { timingSafeEqual } from 'node:crypto';
import http from 'node:http';

function extractToken(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    const queryToken = parsed.searchParams.get('token');
    if (queryToken) return queryToken;
    if (parsed.hash) {
      const hashParams = new URLSearchParams(parsed.hash.replace(/^#/, ''));
      const hashToken = hashParams.get('token');
      if (hashToken) return hashToken;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Resolves the running official DeepSeek Harness web server's loopback port and auth token
 * from the Cordis plugin context so paired mobile devices can be granted session access.
 */
export function resolveDshTarget(ctx) {
  const webServer = ctx?.webServer;
  if (!webServer) return null;

  let origin = null;
  try {
    const raw = typeof webServer.getOrigin === 'function' ? webServer.getOrigin() : webServer.origin;
    if (raw) origin = raw instanceof URL ? raw : new URL(String(raw));
  } catch {
    return null;
  }
  if (!origin) return null;

  const port = origin.port
    ? Number(origin.port)
    : origin.protocol === 'https:'
      ? 443
      : 80;
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;

  let token = null;
  const connection = ctx.get ? ctx.get('connection', false) : ctx.connection;
  try {
    if (typeof connection?.authenticatedUrl === 'function') {
      token = extractToken(connection.authenticatedUrl(origin.href));
    }
  } catch {
    // Fallback below.
  }

  if (!token && typeof ctx.emit === 'function') {
    try {
      const entries = [];
      ctx.emit(webServer, 'webserver/entry-url', origin.href, entries);
      for (const entry of entries) {
        const candidate = typeof entry === 'string' ? entry : entry?.url;
        const found = extractToken(candidate);
        if (found) {
          token = found;
          break;
        }
      }
    } catch {
      // Fallback below.
    }
  }

  if (!token) {
    const direct = webServer.token ?? connection?.token ?? process.env.DSH_TOKEN ?? null;
    if (typeof direct === 'string' && direct.length > 0) token = direct;
  }

  if (!token) return null;
  return { port, token };
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

function matches(expected, actual) {
  const bytes = Buffer.from(actual ?? '');
  return bytes.length === expected.length && timingSafeEqual(expected, bytes);
}

/**
 * Minimal loopback device-status HTTP server for the gateway's `agents` stream.
 * Exposes only non-privileged status endpoints matching dsh-nsh mobile expectations.
 */
export async function startDeviceStatusServer({ token, version }) {
  const expected = Buffer.from(token);
  const identity = {
    name: 'dsh-nsh-link',
    version,
    capabilities: ['pairing'],
  };
  const server = http.createServer((req, res) => {
    const cookie = (req.headers.cookie ?? '')
      .split(';')
      .map((part) => part.trim())
      .find((part) => part.startsWith('dsh-go-agents-auth='));
    if (!matches(expected, cookie?.slice('dsh-go-agents-auth='.length))) {
      return sendJson(res, 401, { error: { code: 'unauthorized' } });
    }
    if (req.method !== 'GET') {
      return sendJson(res, 403, { error: { code: 'forbidden' } });
    }
    switch (req.url) {
      case '/':
        return sendJson(res, 200, identity);
      case '/dsh-go/v1/agent-host':
      case '/dsh-go/v1/agent-host?ping=1':
        return sendJson(res, 200, { v: 1, version });
      case '/dsh-go/v1/dsh':
        return sendJson(res, 200, {
          v: 1,
          installed: true,
          running: true,
          version,
          port: null,
          token: null,
        });
      default:
        return sendJson(res, 404, { error: { code: 'not-found' } });
    }
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  return {
    host: '127.0.0.1',
    port: address.port,
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
