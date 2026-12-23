import assert from 'node:assert/strict';
import { test } from 'node:test';
import { classicAsset, sacAddress } from '../lib/asset.js';
import { USDC_ISSUER } from '../lib/config.js';
import { flagMask } from '../lib/flags.js';
import { verdict } from '../lib/verdict.js';

test('derives the published testnet USDC contract', () => {
  assert.equal(
    sacAddress('USDC', USDC_ISSUER),
    'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA',
  );
});

test('rejects malformed codes and issuers', () => {
  for (const code of ['', 'US C', 'ABCDEFGHIJKLM']) {
    assert.throws(() => classicAsset(code, USDC_ISSUER), /asset code/);
  }
  assert.throws(() => classicAsset('USDC', 'GABC'), /issuer/);
});

test('maps Horizon flags and refuses to assume a missing one is off', () => {
  const flags = {
    auth_required: false,
    auth_revocable: true,
    auth_immutable: false,
    auth_clawback_enabled: true,
  };
  assert.equal(flagMask(flags), 6);
  assert.throws(() => flagMask({ auth_required: false, auth_revocable: false }), /clawback/);
});

test('decides like the contract: address first, then the flag policy', () => {
  const base = { offered: 'A', expected: 'A', flags: 2, allowedFlags: 2 };
  assert.equal(verdict(base).accepted, true);
  assert.equal(verdict({ ...base, offered: 'B', flags: 7 }).error, 'WrongIssuer');
  assert.deepEqual(verdict({ ...base, allowedFlags: 0 }), {
    accepted: false,
    error: 'RiskyAsset',
    disallowed: ['auth_revocable'],
  });
});
