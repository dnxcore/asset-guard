import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { attestationServer } from '../attester/server.js';

async function start(t, produce) {
  const server = attestationServer(produce).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

test('serves a report and nothing else the signer returned', async (t) => {
  const url = await start(t, async () => ({ report: { flags: 2 }, signature: 'ab', extra: 1 }));
  const response = await fetch(`${url}/attestation`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { report: { flags: 2 }, signature: 'ab' });
  assert.equal((await fetch(`${url}/other`)).status, 404);
  assert.equal((await fetch(`${url}/attestation`, { method: 'POST' })).status, 404);
});

test('signs nothing when the issuer cannot be read', async (t) => {
  t.mock.method(console, 'error', () => {});
  const url = await start(t, async () => {
    throw new Error('Horizon answered 500 for a private detail');
  });
  const response = await fetch(`${url}/attestation`);
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /private detail/);
});
