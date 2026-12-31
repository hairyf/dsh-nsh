// SPDX-License-Identifier: AGPL-3.0-only
// DSH Remote v1 control channel. Each accepted NSH link carries one existing
// encrypted gateway wire. Only the parent pipe supplies the device credentials.
import { randomUUID } from 'node:crypto';
import { Duplex } from 'node:stream';
import { frame } from './wire.js';

const LIMIT = 256 * 1024;

export function serveAccount(config, accept) {
  const { server, deviceId, clientVersion } = config;
  let current, retry, stopped = false, delay = 1000;
  const url = server.replace(/^http/, 'ws') + '/ws/v1/connect';
  function start() {
    const socket = current = new WebSocket(url);
    const links = new Map();
    let ready = false;
    let timeout = setTimeout(() => socket.close(), 15000);
    const send = (type, payload) => {
      if (socket.readyState !== WebSocket.OPEN || socket.bufferedAmount > 4 * LIMIT) throw Error();
      socket.send(JSON.stringify({ v: 1, id: randomUUID(), type, timestamp: Date.now(), payload }));
    };
    socket.onopen = () => {
      if (stopped) return socket.close();
      send('hello', { role: 'host', deviceId, accessToken: config.accessToken, protocols: [1], capabilities: ['transport.relay'], clientVersion });
    };
    socket.onerror = () => socket.close();
    socket.onclose = () => {
      clearTimeout(timeout);
      for (const link of links.values()) link.stream.destroy();
      if (stopped) return;
      retry = setTimeout(start, delay);
      delay = Math.min(delay * 2, 30000);
    };
    function incoming(p) {
      const { connectionId, clientDeviceId, clientIdentityKey } = p;
      if (!connectionId || links.has(connectionId) || links.size >= 32 || p.authorization !== 'account' ||
          !clientDeviceId || !p.preferredTransports?.includes('relay') || !/^[A-Za-z0-9_-]{43}$/.test(clientIdentityKey)) {
        return send('connect.rejected', { connectionId, code: 'MEMBERSHIP_REQUIRED' });
      }
      const route = { connectionId, targetDeviceId: clientDeviceId };
      let counter = -1;
      const stream = new Duplex({
        read() {},
        write(chunk, _, done) {
          try {
            if (chunk.length < 3 || chunk.readUInt16BE() !== chunk.length - 2) throw Error();
            const data = chunk.subarray(2).toString('base64url');
            if (counter < 0) send('secure.handshake', { ...route, step: 2, data });
            else send('relay', { ...route, counter, ciphertext: data });
            counter++;
            done();
          } catch { done(Error('remote/closed')); }
        },
      });
      links.set(connectionId, { stream, counter: -1 });
      stream.once('close', () => links.delete(connectionId));
      accept(stream, { connectionId, clientIdentityKey });
      send('connect.accepted', { connectionId });
    }
    socket.onmessage = ({ data }) => {
      if (stopped) return;
      try {
        if (typeof data !== 'string' || data.length > LIMIT) throw Error();
        const { v, type, payload: p } = JSON.parse(data);
        if (v !== 1 || !p) throw Error();
        if (type === 'hello.ack' && p.protocol === 1 && !ready) {
          ready = true;
          delay = 1000;
          clearTimeout(timeout);
          timeout = setTimeout(() => socket.close(), Math.max(30000, p.heartbeatIntervalMs * 3));
          return;
        }
        if (!ready) throw Error();
        if (type === 'ping') {
          timeout.refresh();
          return send('pong', { nonce: p.nonce });
        }
        if (type === 'connect.incoming') return incoming(p);
        const link = links.get(p.connectionId);
        if (!link) return;
        if (type === 'error') return link.stream.destroy();
        if (p.targetDeviceId !== deviceId) return link.stream.destroy();
        const first = link.counter < 0;
        if (first ? type !== 'secure.handshake' || p.step !== 1 : type !== 'relay' || p.counter !== link.counter) {
          return link.stream.destroy();
        }
        const bytes = Buffer.from(first ? p.data : p.ciphertext, 'base64url');
        if (!bytes.length || bytes.length > 65535 || link.stream.readableLength > LIMIT) return link.stream.destroy();
        link.counter++;
        link.stream.push(frame(bytes));
      } catch { socket.close(); }
    };
  }
  start();
  return () => {
    stopped = true;
    clearTimeout(retry);
    current.close();
  };
}
