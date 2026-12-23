// Transaction helpers for the deploy and verify scripts.
import { readFileSync } from 'node:fs';
import {
  Address,
  BASE_FEE,
  Keypair,
  Operation,
  SorobanDataBuilder,
  TransactionBuilder,
  hash,
  humanizeEvents,
  rpc,
  scValToNative,
  xdr,
} from '@stellar/stellar-sdk';
import { server } from '../lib/chain.js';
import { EXPLORER_URL, NETWORK_PASSPHRASE } from '../lib/config.js';

export const DAY = 17_280; // ledgers
export const LIFETIME = 120 * DAY;

export const txUrl = (hash_) => `${EXPLORER_URL}/tx/${hash_}`;
export const contractUrl = (id) => `${EXPLORER_URL}/contract/${id}`;

export function readWasm(name) {
  const bytes = readFileSync(
    new URL(`../target/wasm32v1-none/release/${name}.wasm`, import.meta.url),
  );
  return { bytes, hash: Buffer.from(hash(bytes)).toString('hex') };
}

/** Friendbot refuses accounts that already exist, which is fine. */
export async function fund(key) {
  try {
    await server.getAccount(key.publicKey());
  } catch {
    await server.requestAirdrop(key.publicKey());
  }
}

async function builder(source, fee = BASE_FEE) {
  return new TransactionBuilder(await server.getAccount(source.publicKey()), {
    fee,
    networkPassphrase: NETWORK_PASSPHRASE,
  }).setTimeout(120);
}

async function send(tx) {
  const sent = await server.sendTransaction(tx);
  if (sent.status !== 'PENDING') {
    throw new Error(`not accepted: ${sent.status} ${sent.errorResult?.result?.type ?? ''}`);
  }
  const result = await server.pollTransaction(sent.hash, { attempts: 60 });
  return { hash: sent.hash, result };
}

/** Signs, submits and requires success. Soroban operations are simulated first. */
export async function submit(source, operation, { soroban = true, sorobanData } = {}) {
  const build = await builder(source);
  build.addOperation(operation);
  if (sorobanData) build.setSorobanData(sorobanData);
  let tx = build.build();
  if (soroban) tx = await server.prepareTransaction(tx);
  tx.sign(source);
  const { hash: txHash, result } = await send(tx);
  if (result.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new Error(`transaction ${txHash} ended ${result.status}`);
  }
  return {
    hash: txHash,
    value: result.returnValue ? scValToNative(result.returnValue) : undefined,
  };
}

export async function invoke(source, contractId, method, args) {
  return submit(
    source,
    Operation.invokeContractFunction({ contract: contractId, function: method, args }),
  );
}

export async function uploadWasm(source, wasm) {
  await submit(source, Operation.uploadContractWasm({ wasm: wasm.bytes }));
  return wasm.hash;
}

export async function createContract(source, wasmHash, constructorArgs) {
  const { hash: txHash, value } = await submit(
    source,
    Operation.createCustomContract({
      address: new Address(source.publicKey()),
      wasmHash: Buffer.from(wasmHash, 'hex'),
      salt: Keypair.random().rawPublicKey(),
      constructorArgs,
    }),
  );
  return { id: value, tx: txHash };
}

export function instanceKey(contractId) {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contractId).toScAddress(),
      key: xdr.ScVal.scvLedgerKeyContractInstance(),
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
}

export function codeKey(wasmHash) {
  return xdr.LedgerKey.contractCode(
    new xdr.LedgerKeyContractCode({ hash: Buffer.from(wasmHash, 'hex') }),
  );
}

export function dataKey(contractId, key) {
  return xdr.LedgerKey.contractData(
    new xdr.LedgerKeyContractData({
      contract: new Address(contractId).toScAddress(),
      key,
      durability: xdr.ContractDataDurability.persistent,
    }),
  );
}

/** Days until the entry is archived, at about 5 s per ledger. */
export async function daysLeft(ledgerKey) {
  const { entries, latestLedger } = await server.getLedgerEntries(ledgerKey);
  if (!entries.length) return null;
  return (entries[0].liveUntilLedgerSeq - latestLedger) / DAY;
}

/** Extends one entry to about 120 days, unless it already has nearly that. */
export async function extendLifetime(source, ledgerKey) {
  if ((await daysLeft(ledgerKey)) > 119.9) return null;
  const data = new SorobanDataBuilder().setReadOnly([ledgerKey]).build();
  const { hash: txHash } = await submit(
    source,
    Operation.extendFootprintTtl({ extendTo: LIFETIME }),
    { sorobanData: data },
  );
  return txHash;
}

/** The contract error a failed transaction stopped on, from RPC diagnostics. */
export function contractError(result) {
  const events = humanizeEvents(result.diagnosticEventsXdr ?? []);
  for (const event of events) {
    const found = event.topics?.find?.((topic) => topic?.type === 'contract');
    if (found) return found.code;
  }
  return null;
}

/**
 * Submits a contract call that is meant to fail, so that the refusal is in the
 * ledger. Simulation cannot prepare a failing call, so the footprint (the
 * entries it may read) and the resource budget are declared by hand.
 */
export async function submitRefused(source, { contractId, method, args, reads, authorize }) {
  const auth = authorize
    ? [
        new xdr.SorobanAuthorizationEntry({
          credentials: xdr.SorobanCredentials.sorobanCredentialsSourceAccount(),
          rootInvocation: new xdr.SorobanAuthorizedInvocation({
            function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
              new xdr.InvokeContractArgs({
                contractAddress: new Address(contractId).toScAddress(),
                functionName: method,
                args,
              }),
            ),
            subInvocations: [],
          }),
        }),
      ]
    : [];
  const build = await builder(source);
  build.addOperation(
    Operation.invokeContractFunction({ contract: contractId, function: method, args, auth }),
  );
  build.setSorobanData(
    new SorobanDataBuilder()
      .setReadOnly(reads)
      .setResources(20_000_000, 100_000, 0)
      .setResourceFee('20000000') // 2 XLM ceiling; the unused part is refunded.
      .build(),
  );
  const tx = build.build();
  tx.sign(source);
  const { hash: txHash, result } = await send(tx);
  if (result.status !== rpc.Api.GetTransactionStatus.FAILED) {
    throw new Error(`transaction ${txHash} should have failed but ended ${result.status}`);
  }
  return { hash: txHash, code: contractError(result) };
}
