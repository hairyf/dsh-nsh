// SPDX-License-Identifier: AGPL-3.0-only
// dsh-nsh desktop gateway entry point, 2026-12-25. See NOTICE.md.
import { randomBytes, randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { linkSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createTcpServer } from 'node:net';
import { Gateway } from './lib/gateway/gateway.js';
import { deviceHandler, managementHandler } from './host.js';

const host = '127.0.0.1';
const servers = [];
let gateway, descriptor;

function stop(code = 0) {
  try { gateway?.close(); } catch { code = 1; }
  for (const server of servers) server.close();
  try {
    if (descriptor && readFileSync('host.json', 'utf8') === descriptor) unlinkSync('host.json');
  } catch { /* Already released. */ }
  process.exit(code);
}

async function listen(handler) {
  const server = createServer({ requestTimeout: 15_000, headersTimeout: 10_000 }, async (req, res) => {
    try { await handler(req, res); } catch { res.destroy(); }
  });
  servers.push(server);
  server.listen(0, host);
  await once(server, 'listening');
  return server.address().port;
}

async function main() {
  if (Number(process.versions.node.split('.')[0]) < 22) stop(22);
  process.stdin.once('end', () => stop());
  process.stdin.once('error', () => stop(1));
  process.stdin.resume();
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => stop());

  const peer = randomBytes(32).toString('base64url');
  const token = randomBytes(32).toString('base64url');
  const peerPort = await listen(deviceHandler(peer));
  gateway = new Gateway({ dataRoot: process.cwd(), version: '0.1.0', token: () => peer,
    target: () => ({ host, port: peerPort }) });
  // No session credentials in argv, files, management HTTP or device status.
  createInterface({ input: process.stdin }).on('line', line => {
    try {
      const { id, target, account } = JSON.parse(line);
      if (account !== undefined) gateway.setAccount(account);
      else if (id === null && target === null) gateway.clearSessions();
      else gateway.setSession(id, target);
      process.stdout.write('ok\n');
    } catch { process.stdout.write('denied\n'); }
  });
  const port = await listen(managementHandler(token, gateway));
  // Only the Noise receiver is a tunnel target. It outlives LAN pairing expiry.
  const tunnel = createTcpServer(socket => gateway.acceptTunnel(socket));
  servers.push(tunnel);
  tunnel.listen(0, host);
  await once(tunnel, 'listening');
  const tunnelPort = tunnel.address().port;
  const text = JSON.stringify({ v: 1, pid: process.pid, url: `http://${host}:${port}`, token, tunnelPort, owner: 'dsh-nsh-pairing' });
  const tmp = `host.${randomUUID()}.tmp`;
  writeFileSync(tmp, text, { mode: 0o600, flag: 'wx' });
  try {
    // Never replace another owner's discovery file, even during concurrent startup.
    linkSync(tmp, 'host.json');
    descriptor = text;
  } finally { unlinkSync(tmp); }
}

main().catch(() => stop(1));
