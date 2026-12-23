// Checks a deployment record against Testnet. Needs no keys and no funds.
//
//   npm run verify                     checks deployments/testnet.json
//   npm run verify -- <record.json>
import { existsSync, readFileSync } from 'node:fs';
import { Address, Keypair, TransactionBuilder } from '@stellar/stellar-sdk';
import { sacAddress } from '../lib/asset.js';
import { readPolicy, server, simulate, simulateCheck, GUARD_ERRORS } from '../lib/chain.js';
import { HORIZON_URL, NETWORK_PASSPHRASE } from '../lib/config.js';
import { describeFlags } from '../lib/flags.js';
import { observeIssuer } from '../lib/horizon.js';
import { networkId, signReport } from '../lib/report.js';
import * as net from './testnet.js';

const record = JSON.parse(readFileSync(process.argv[2] ?? 'deployments/testnet.json', 'utf8'));
const { asset, lookalike, contracts, transactions } = record;
let failures = 0;

function check(ok, label, detail = '') {
  if (!ok) failures += 1;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail && `  (${detail})`}`);
}

const names = {
  guard: 'asset_guard',
  strictGuard: 'asset_guard',
  receiver: 'asset_guard_receiver',
  verifier: 'asset_guard_verifier',
};

console.log('Contracts');
for (const [name, { id, wasmHash }] of Object.entries(contracts)) {
  const { entries } = await server.getLedgerEntries(net.instanceKey(id));
  if (!entries.length) {
    check(false, `${name} ${id}`, 'not on the ledger; testnet may have been reset');
    continue;
  }
  const executable = entries[0].val.contractData.val.instance.executable;
  const onChain = Buffer.from(executable.wasmHash.toXDR()).toString('hex');
  const days = Math.min(
    await net.daysLeft(net.instanceKey(id)),
    await net.daysLeft(net.codeKey(wasmHash)),
  );
  check(onChain === wasmHash, `${name} ${id} runs the recorded code`);
  check(days > 7, `${name} stays live`, `${days.toFixed(0)} days left`);
  const file = `target/wasm32v1-none/release/${names[name]}.wasm`;
  if (existsSync(file)) {
    check(net.readWasm(names[name]).hash === wasmHash, `${name} matches your local build`);
  }
}

console.log('\nConfiguration');
const derived = sacAddress(asset.code, asset.issuer);
check(derived === asset.contract, `${asset.code} from the recorded issuer is ${derived}`);
check(sacAddress(lookalike.code, lookalike.issuer) === lookalike.contract, 'look-alike address');
for (const name of ['guard', 'strictGuard']) {
  const policy = await readPolicy(contracts[name].id);
  check(policy.asset === derived, `${name} derived the same address on-chain`);
  check(
    policy.allowed_flags === contracts[name].allowedFlags,
    `${name} allows: ${describeFlags(policy.allowed_flags)}`,
  );
  check(policy.verifier === contracts.verifier.id, `${name} uses the recorded verifier`);
  check(policy.attester === record.attester, `${name} trusts the recorded attester`);
}
const live = await observeIssuer(asset.issuer);
check(true, `issuer flags now: ${describeFlags(live.flags)}`);

console.log('\nTransactions');
for (const [name, expected] of Object.entries(transactions)) {
  const response = await fetch(`${HORIZON_URL}/transactions/${expected.hash}`);
  if (!response.ok) {
    check(false, `${name} ${expected.hash}`, `Horizon ${response.status}`);
    continue;
  }
  const found = await response.json();
  check(
    found.successful === expected.successful,
    `${name} ${found.successful ? 'succeeded' : 'failed'} in ledger ${found.ledger}`,
    net.txUrl(expected.hash),
  );
  if (!expected.error) continue;
  const [operation] = TransactionBuilder.fromXDR(found.envelope_xdr, NETWORK_PASSPHRASE).operations;
  const call = operation.func.invokeContract;
  const offeredAt = call.functionName.toString() === 'deposit' ? 1 : 0;
  const offered = Address.fromScVal(call.args[offeredAt]).toString();
  const wanted = expected.error === 'WrongIssuer' ? lookalike.contract : asset.contract;
  check(offered === wanted, `${name} offered ${offered}`);
  // RPC keeps diagnostics for a few days only; Horizon keeps the failure.
  const result = await server.getTransaction(expected.hash);
  if (result.status === 'FAILED') {
    const code = GUARD_ERRORS[net.contractError(result)];
    check(code === expected.error, `${name} stopped on ${code}`);
  } else {
    console.log(`  -  ${name}: diagnostics no longer kept by RPC; recorded ${expected.error}`);
  }
}

console.log('\nThe deployed guard, asked now');
const stranger = Keypair.random();
const report = {
  network: networkId(),
  guard: contracts.guard.id,
  asset: derived,
  observed_ledger: (await server.getLatestLedger()).sequence,
  flags: live.flags,
};
for (const [offered, wanted] of [
  [lookalike.contract, 'WrongIssuer'],
  [derived, 'InvalidSignature'],
]) {
  const signed = { ...report, asset: offered };
  const answer = await simulateCheck(
    contracts.guard.id,
    offered,
    signed,
    signReport(stranger, signed),
  );
  check(answer.error === wanted, `offered ${offered} with a stranger’s signature: ${answer.error}`);
}
const held = await simulate(contracts.receiver.id, 'balance', [
  new Address(record.depositor).toScVal(),
]);
check(held.ok && held.value > 0n, `receiver still records a ${Number(held.value) / 1e7} USDC deposit`);

console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exitCode = failures ? 1 : 0;
