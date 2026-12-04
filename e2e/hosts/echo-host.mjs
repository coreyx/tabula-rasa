#!/usr/bin/env node
/**
 * A tiny native messaging host for browser tests. Chrome starts it through the host manifest that
 * e2e/native-host.ts writes, sends length-prefixed JSON on stdin, and reads replies on stdout.
 * Every message comes back wrapped as `{ echo: <message> }`, so a test can tell the reply from its request.
 */
import { stdin, stdout } from 'node:process';

let pending = Buffer.alloc(0);

/** Writes one message in Chrome's native messaging framing: a 4-byte length in native byte order, then UTF-8 JSON. */
function send(message) {
  const body = Buffer.from(JSON.stringify(message), 'utf8');
  const head = Buffer.alloc(4);
  head.writeUInt32LE(body.length);
  stdout.write(Buffer.concat([head, body]));
}

stdin.on('data', (chunk) => {
  pending = Buffer.concat([pending, chunk]);
  // A chunk can hold part of a message or several messages, so read whole frames only.
  while (pending.length >= 4) {
    const length = pending.readUInt32LE(0);
    if (pending.length < 4 + length) break;
    const message = JSON.parse(pending.subarray(4, 4 + length).toString('utf8'));
    pending = pending.subarray(4 + length);
    send({ echo: message });
  }
});

// Chrome closes stdin when the extension disconnects; the host must exit then.
stdin.on('end', () => process.exit(0));
