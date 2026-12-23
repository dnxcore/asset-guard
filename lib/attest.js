import { sacAddress } from './asset.js';
import { readPolicy, server } from './chain.js';
import { observeIssuer } from './horizon.js';
import { networkId, signReport, toHex } from './report.js';

/**
 * Reads the guard's asset from the chain and the issuer's flags from Horizon,
 * and signs exactly what it read. It never decides whether the flags are
 * acceptable; the guard's policy does that.
 */
export async function attest(guardId, signer) {
  const policy = await readPolicy(guardId);
  if (sacAddress(policy.code, policy.issuer) !== policy.asset) {
    throw new Error('The guard reports an asset address that does not match its code and issuer.');
  }
  // Horizon and RPC can be a ledger apart; take the older one so the report is
  // never "from the future" for the node that executes it.
  const { sequence } = await server.getLatestLedger();
  const seen = await observeIssuer(policy.issuer);
  const report = {
    network: networkId(),
    guard: guardId,
    asset: policy.asset,
    observed_ledger: Math.min(sequence, seen.ledger),
    flags: seen.flags,
  };
  return {
    report,
    signature: signReport(signer, report),
    isCurrentAttester: toHex(signer.rawPublicKey()) === policy.attester,
  };
}
