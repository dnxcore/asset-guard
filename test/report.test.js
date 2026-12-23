import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import { signReport, signingBytes, toHex } from '../lib/report.js';

const vector = JSON.parse(readFileSync(new URL('../test-vectors/report.json', import.meta.url)));
const contract = (byte) => StrKey.encodeContract(Buffer.alloc(32, byte));
const report = {
  network: '33'.repeat(32),
  guard: contract(0x11),
  asset: contract(0x22),
  observed_ledger: 100,
  flags: 2,
};

// contracts/guard/tests/vector.rs checks the same file against the Rust encoding.
test('the attester signs exactly the bytes the contract verifies', () => {
  const signer = Keypair.fromRawEd25519Seed(Buffer.alloc(32, 7));
  assert.equal(toHex(signingBytes(report)), vector.signing_bytes);
  assert.equal(signReport(signer, report), vector.signature);
  assert.equal(toHex(signer.rawPublicKey()), vector.public_key);
});
