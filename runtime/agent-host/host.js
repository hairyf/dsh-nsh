// SPDX-License-Identifier: AGPL-3.0-only
// Adapted from dsh-Go agent-host/lib/server.js, 2026-12-25. See NOTICE.md.
import { timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';

const version = '0.1.0';
const source = '/dsh-nsh/source';
const identity = { name: 'dsh-go-agent-host', version, capabilities: ['pairing'], source };

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

// Neither transport errors nor relay responses are safe to reflect verbatim.
function error(res, status, code) {
  send(res, status, { error: { code } });
}

async function readJson(req) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    if ((bytes += chunk.length) > 4096) return {};
    chunks.push(chunk);
  }
  try { return Object(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { return {}; }
}

function matches(expected, actual) {
  const bytes = Buffer.from(actual ?? '');
  return bytes.length === expected.length && timingSafeEqual(expected, bytes);
}

function sources() {
  const files = ['NOTICE.md', 'LICENSE', 'package.json', 'host.js', 'main.js',
    'lib/gateway/gateway.js', 'lib/gateway/account.js', 'lib/gateway/noise.js', 'lib/gateway/relay.js', 'lib/gateway/wire.js'];
  return Object.fromEntries(files.map(name => [name, readFileSync(new URL(name, import.meta.url), 'utf8')]));
}

// This function has no reference to the gateway, its data, or the manager token.
export function deviceHandler(token) {
  const expected = Buffer.from(token);
  return (req, res) => {
    const cookie = (req.headers.cookie ?? '').split(';').map(part => part.trim())
      .find(part => part.startsWith('dsh-go-agents-auth='));
    if (!matches(expected, cookie?.slice('dsh-go-agents-auth='.length))) return error(res, 401, 'unauthorized');
    if (req.method !== 'GET') return error(res, 403, 'forbidden');
    res.setHeader('Link', `<${source}>; rel="source"; title="AGPL-3.0 source code"`);
    switch (req.url) {
      case '/': return send(res, 200, identity);
      case '/dsh-go/v1/agent-host':
      case '/dsh-go/v1/agent-host?ping=1': return send(res, 200, { v: 1, version, source });
      case '/dsh-go/v1/dsh':
        return send(res, 200, { v: 1, installed: false, running: false, version: null, port: null, token: null });
      case source: return send(res, 200, sources());
      default: return error(res, 404, 'not-found');
    }
  };
}

export function managementHandler(token, gateway) {
  const expected = Buffer.from(`Bearer ${token}`);
  return async (req, res) => {
    if (req.headers.origin || !matches(expected, req.headers.authorization)) return error(res, 401, 'unauthorized');
    if (req.url === '/' && req.method === 'GET') return send(res, 200, identity);
    if (req.url !== '/dsh-go/v1/gateway') return error(res, 404, 'not-found');
    return gateway.handle(req, res, new URL(req.url, 'http://127.0.0.1'), { send, error, readJson });
  };
}
