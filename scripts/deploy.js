// Deploys a complete Asset Guard setup to Testnet and runs it for real:
// a USDC deposit, refusals recorded in the ledger, and an attester rotation.
//
//   npm run demo       build, deploy, run; writes deployments/local.json
//   npm run redeploy   the same, but writes deployments/testnet.json
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { Address, Asset, Keypair, Operation, nativeToScVal, xdr } from '@stellar/stellar-sdk';
import { attest } from '../lib/attest.js';
import { GUARD_ERRORS, readPolicy, server, simulate, simulateCheck } from '../lib/chain.js';
import { sacAddress } from '../lib/asset.js';
import { NETWORK_PASSPHRASE, USDC_ISSUER } from '../lib/config.js';
import { loadOrCreateKey } from '../lib/keys.js';
import { reportScVal, signatureScVal, toHex } from '../lib/report.js';
import * as net from './testnet.js';

const publish = process.argv.includes('--publish');
const output = publish ? 'deployments/testnet.json' : 'deployments/local.json';
const MAX_AGE = 120; // ledgers, about 10 minutes
const UNIT = 10_000_000n; // one token in stroops
const DEPOSIT = 5n * UNIT;
const AUTH_REVOCABLE = 2;
const WITHDRAW = 1n * UNIT;

const step = (text) => console.log(`\n== ${text}`);
const address = (value) => new Address(value).toScVal();
const amount = (value) => nativeToScVal(value, { type: 'i128' });
const publicKey = (key) => xdr.ScVal.scvBytes(key.rawPublicKey());
const reportArgs = ({ report, signature }) => [reportScVal(report), signatureScVal(signature)];

async function sacBalance(sac, holder) {
  const result = await simulate(sac, 'balance', [address(holder)]);
  assert.ok(result.ok, result.message);
  return result.value;
}

step('Keys (kept in keys/, never committed) and Friendbot funding');
const admin = loadOrCreateKey('keys/admin.secret');
const depositor = loadOrCreateKey('keys/depositor.secret');
const impostor = loadOrCreateKey('keys/lookalike-issuer.secret');
let attester = loadOrCreateKey('keys/attester.secret');
for (const key of [admin, depositor, impostor]) await net.fund(key);

step('Upload and deploy verifier, guard, strict guard and receiver');
const wasm = {
  guard: net.readWasm('asset_guard'),
  verifier: net.readWasm('asset_guard_verifier'),
  receiver: net.readWasm('asset_guard_receiver'),
};
for (const code of Object.values(wasm)) await net.uploadWasm(admin, code);

const verifier = await net.createContract(admin, wasm.verifier.hash, []);
const guardArgs = (allowedFlags) => [
  address(admin.publicKey()),
  xdr.ScVal.scvString('USDC'),
  address(USDC_ISSUER),
  xdr.ScVal.scvU32(allowedFlags),
  publicKey(attester),
  xdr.ScVal.scvU32(MAX_AGE),
  address(verifier.id),
];
// Circle's issuer is revocable, so a guard for its USDC has to say it accepts that.
const guard = await net.createContract(admin, wasm.guard.hash, guardArgs(AUTH_REVOCABLE));
const strict = await net.createContract(admin, wasm.guard.hash, guardArgs(0));
const receiver = await net.createContract(admin, wasm.receiver.hash, [address(guard.id)]);
const contracts = { guard, strictGuard: strict, receiver, verifier };
for (const [name, { id }] of Object.entries(contracts)) console.log(`${name.padEnd(12)} ${id}`);

const usdc = new Asset('USDC', USDC_ISSUER);
const usdcSac = sacAddress('USDC', USDC_ISSUER);
assert.equal((await readPolicy(guard.id)).asset, usdcSac);

step('Buy testnet USDC on the DEX with Friendbot XLM');
const submitClassic = (source, operation) => net.submit(source, operation, { soroban: false });
const trust = (asset) => submitClassic(depositor, Operation.changeTrust({ asset }));
await trust(usdc);
const purchase = await submitClassic(
  depositor,
  Operation.pathPaymentStrictReceive({
    sendAsset: Asset.native(),
    sendMax: '1000',
    destination: depositor.publicKey(),
    destAsset: usdc,
    destAmount: '5',
  }),
);
console.log(net.txUrl(purchase.hash));

step('Deposit 5 USDC with a live attestation');
const held = await sacBalance(usdcSac, receiver.id);
const fresh = await attest(guard.id, attester);
console.log(`issuer flags ${fresh.report.flags} at ledger ${fresh.report.observed_ledger}`);
const depositArgs = (offered, signed) => [
  address(depositor.publicKey()),
  address(offered),
  amount(DEPOSIT),
  ...reportArgs(signed),
];
const deposit = await net.invoke(depositor, receiver.id, 'deposit', depositArgs(usdcSac, fresh));
assert.equal(await sacBalance(usdcSac, receiver.id), held + DEPOSIT);
console.log(net.txUrl(deposit.hash));

step('Withdraw 1 USDC (needs no attestation)');
const withdrawal = await net.invoke(depositor, receiver.id, 'withdraw', [
  address(depositor.publicKey()),
  amount(WITHDRAW),
]);
assert.equal(await sacBalance(usdcSac, receiver.id), held + DEPOSIT - WITHDRAW);
console.log(net.txUrl(withdrawal.hash));

step('Issue a second asset that also calls itself USDC');
const fake = new Asset('USDC', impostor.publicKey());
const fakeSac = sacAddress('USDC', impostor.publicKey());
await trust(fake);
await submitClassic(
  impostor,
  Operation.payment({ destination: depositor.publicKey(), asset: fake, amount: '1000' }),
);
if (!(await server.getLedgerEntries(net.instanceKey(fakeSac))).entries.length) {
  await net.submit(admin, Operation.createStellarAssetContract({ asset: fake }));
}
console.log(`look-alike contract ${fakeSac}`);

step('Offer the look-alike to the receiver: the network records the refusal');
const guardReads = [
  net.instanceKey(guard.id),
  net.codeKey(wasm.guard.hash),
  net.instanceKey(verifier.id),
  net.codeKey(wasm.verifier.hash),
];
const wrongIssuer = await net.submitRefused(depositor, {
  contractId: receiver.id,
  method: 'deposit',
  args: depositArgs(fakeSac, await attest(guard.id, attester)),
  reads: [net.instanceKey(receiver.id), net.codeKey(wasm.receiver.hash), ...guardReads],
  authorize: true,
});
assert.equal(GUARD_ERRORS[wrongIssuer.code], 'WrongIssuer');
assert.equal(await sacBalance(fakeSac, receiver.id), 0n);
console.log(`WrongIssuer  ${net.txUrl(wrongIssuer.hash)}`);

step('The same real USDC, offered to a guard that allows no issuer flag');
const strictReport = await attest(strict.id, attester);
const risky = await net.submitRefused(depositor, {
  contractId: strict.id,
  method: 'check',
  args: [address(usdcSac), ...reportArgs(strictReport)],
  reads: [net.instanceKey(strict.id), ...guardReads.slice(1)],
});
assert.equal(GUARD_ERRORS[risky.code], 'RiskyAsset');
console.log(`RiskyAsset   ${net.txUrl(risky.hash)}`);

step('Rotate the attester key');
const retired = attester;
attester = Keypair.random();
const rotation = await net.invoke(admin, guard.id, 'set_attester', [publicKey(attester)]);
const oldSigned = await attest(guard.id, retired);
assert.equal(
  (await simulateCheck(guard.id, usdcSac, oldSigned.report, oldSigned.signature)).error,
  'InvalidSignature',
);
const newSigned = await attest(guard.id, attester);
assert.ok((await simulateCheck(guard.id, usdcSac, newSigned.report, newSigned.signature)).accepted);
// A report cannot be edited after signing.
const edited = { ...newSigned.report, flags: 0 };
assert.equal(
  (await simulateCheck(guard.id, usdcSac, edited, newSigned.signature)).error,
  'InvalidSignature',
);
console.log(`old key refused, new key accepted: ${net.txUrl(rotation.hash)}`);
// Both guards use one attester, so move the strict one to the new key as well.
await net.invoke(admin, strict.id, 'set_attester', [publicKey(attester)]);
writeFileSync('keys/attester.secret', `${attester.secret()}\n`, { mode: 0o600 });

step('Extend every entry to about 120 days');
const balanceKey = (name, holder) =>
  xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(name), address(holder)]);
const entries = [
  ...Object.values(wasm).map(({ hash }) => net.codeKey(hash)),
  ...Object.values(contracts).map(({ id }) => net.instanceKey(id)),
  net.instanceKey(fakeSac),
  net.dataKey(receiver.id, balanceKey('Balance', depositor.publicKey())),
  net.dataKey(usdcSac, balanceKey('Balance', receiver.id)),
];
for (const entry of entries) await net.extendLifetime(admin, entry);
const days = Math.min(...(await Promise.all(entries.map(net.daysLeft))));
console.log(`shortest remaining lifetime: ${days.toFixed(1)} days`);

const record = {
  network: NETWORK_PASSPHRASE,
  deployedAt: new Date().toISOString(),
  asset: { code: 'USDC', issuer: USDC_ISSUER, contract: usdcSac },
  lookalike: { code: 'USDC', issuer: impostor.publicKey(), contract: fakeSac },
  contracts: {
    guard: { ...guard, wasmHash: wasm.guard.hash, allowedFlags: AUTH_REVOCABLE },
    strictGuard: { ...strict, wasmHash: wasm.guard.hash, allowedFlags: 0 },
    receiver: { ...receiver, wasmHash: wasm.receiver.hash },
    verifier: { ...verifier, wasmHash: wasm.verifier.hash },
  },
  attester: toHex(attester.rawPublicKey()),
  depositor: depositor.publicKey(),
  transactions: {
    buyUsdc: { hash: purchase.hash, successful: true },
    deposit: { hash: deposit.hash, successful: true, amount: '5' },
    withdraw: { hash: withdrawal.hash, successful: true, amount: '1' },
    refusedLookalike: { hash: wrongIssuer.hash, successful: false, error: 'WrongIssuer' },
    refusedStrictPolicy: { hash: risky.hash, successful: false, error: 'RiskyAsset' },
    rotateAttester: { hash: rotation.hash, successful: true },
  },
};
writeFileSync(output, `${JSON.stringify(record, null, 2)}\n`);
step(`Done. Record written to ${output}`);
