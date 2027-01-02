// SPDX-License-Identifier: AGPL-3.0-only
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { watchQuickTunnel } from '../lib/tunnel.js';

function connector() {
  const child = new EventEmitter();
  child.stderr = new PassThrough();
  child.kill = () => child.emit('close');
  const endpoints = [];
  const closed = watchQuickTunnel(child, (url) => endpoints.push(url));
  return { child, endpoints, closed };
}

test('quick tunnel only publishes the canonical endpoint while registered', async () => {
  const { child, endpoints, closed } = connector();
  child.stderr.write('https://api.trycloudflare.com\nstatus 4290: rate limit\n');
  child.stderr.write('| https://test-name.trycloud');
  child.stderr.write('flare.com |\n');
  assert.deepEqual(endpoints, []);
  child.stderr.write('Registered tunnel connection\n');
  child.stderr.write('origin status 429 Too Many Requests\n');
  child.stderr.write('Retrying connection\nRegistered tunnel connection\n');
  const endpoint = 'wss://test-name.trycloudflare.com/';
  assert.deepEqual(endpoints, [endpoint, null, endpoint]);
  child.kill();
  await assert.rejects(closed, /tunnel-exited/);
});

test('quick allocation recognizes a split 429 without confusing unrelated failures', async () => {
  const limited = connector();
  limited.child.stderr.write('failed to request quick Tunnel: status 4');
  limited.child.stderr.write('29\n');
  await assert.rejects(limited.closed, /rate-limit/);
  assert.deepEqual(limited.endpoints, []);
  const failed = connector();
  failed.child.stderr.write('status 502: rate limit warning\n');
  failed.child.kill();
  await assert.rejects(failed.closed, /tunnel-exited/);
});
