import { Address, hash, xdr } from '@stellar/stellar-sdk';
import { NETWORK_PASSPHRASE } from './config.js';

export const SIGNING_DOMAIN = 'ASSET-GUARD-RISK-V2';

const bytes = (hex) => Uint8Array.from(hex.match(/../g), (pair) => parseInt(pair, 16));
export const toHex = (data) =>
  Array.from(data, (byte) => byte.toString(16).padStart(2, '0')).join('');

export function networkId(passphrase = NETWORK_PASSPHRASE) {
  return toHex(hash(new TextEncoder().encode(passphrase)));
}

/**
 * The contract's `RiskReport`. A report here is a plain object whose `network`
 * is 32 bytes of hex, the same shape the Stellar CLI accepts as `--report`.
 */
export function reportScVal({ network, guard, asset, observed_ledger, flags }) {
  const entry = (name, val) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(name), val });
  // Soroban requires struct fields in symbol order.
  return xdr.ScVal.scvMap([
    entry('asset', new Address(asset).toScVal()),
    entry('flags', xdr.ScVal.scvU32(flags)),
    entry('guard', new Address(guard).toScVal()),
    entry('network', xdr.ScVal.scvBytes(bytes(network))),
    entry('observed_ledger', xdr.ScVal.scvU32(observed_ledger)),
  ]);
}

/** Exactly what the guard passes to the verifier: XDR of `(domain, report)`. */
export function signingBytes(report) {
  return xdr.ScVal.scvVec([xdr.ScVal.scvString(SIGNING_DOMAIN), reportScVal(report)]).toXDR();
}

/** `signer` is a `Keypair`; the result is a hex Ed25519 signature. */
export function signReport(signer, report) {
  return toHex(signer.sign(signingBytes(report)));
}

export function signatureScVal(signature) {
  return xdr.ScVal.scvBytes(bytes(signature));
}
