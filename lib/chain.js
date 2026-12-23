// Soroban RPC helpers shared by the attester, the scripts and the web checker.
import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  TransactionBuilder,
  rpc,
  scValToNative,
} from '@stellar/stellar-sdk';
import { NETWORK_PASSPHRASE, RPC_URL } from './config.js';
import { reportScVal, signatureScVal, toHex } from './report.js';

export const server = new rpc.Server(RPC_URL);

export const GUARD_ERRORS = {
  1: 'WrongIssuer',
  2: 'InvalidConfig',
  3: 'InvalidReport',
  4: 'FutureReport',
  5: 'StaleReport',
  6: 'RiskyAsset',
  7: 'InvalidSignature',
};

/** Simulates a call without an account, signature or fee. */
export async function simulate(contractId, method, args = []) {
  const nobody = new Account(Keypair.random().publicKey(), '0');
  const tx = new TransactionBuilder(nobody, {
    fee: BASE_FEE,
    networkPassphrase: NETWORK_PASSPHRASE,
  })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(30)
    .build();
  const result = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(result)) {
    const code = /Error\(Contract, #(\d+)\)/.exec(result.error)?.[1];
    return { ok: false, code: code ? Number(code) : null, message: result.error };
  }
  return { ok: true, value: scValToNative(result.result.retval) };
}

async function read(contractId, method, args) {
  const result = await simulate(contractId, method, args);
  if (!result.ok) {
    throw new Error(`${method} on ${contractId} failed: ${result.message.split('\n')[0]}`);
  }
  return result.value;
}

/** A guard's on-chain configuration. */
export async function readPolicy(guardId) {
  const policy = await read(guardId, 'policy');
  return { ...policy, attester: toHex(policy.attester) };
}

/** Asks the deployed guard to decide, without submitting anything. */
export async function simulateCheck(guardId, offered, report, signature) {
  const result = await simulate(guardId, 'check', [
    new Address(offered).toScVal(),
    reportScVal(report),
    signatureScVal(signature),
  ]);
  if (result.ok) return { accepted: true, error: null };
  if (!result.code) throw new Error(result.message.split('\n')[0]);
  return { accepted: false, error: GUARD_ERRORS[result.code] ?? `#${result.code}` };
}
