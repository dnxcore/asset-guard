import { Asset, StrKey } from '@stellar/stellar-sdk';
import { NETWORK_PASSPHRASE } from './config.js';

/** A classic credit asset, or an Error saying which part is wrong. */
export function classicAsset(code, issuer) {
  if (!/^[A-Za-z0-9]{1,12}$/.test(code)) {
    throw new Error('The asset code must be 1 to 12 letters or digits.');
  }
  if (!StrKey.isValidEd25519PublicKey(issuer)) {
    throw new Error('The issuer must be a G… account address.');
  }
  return new Asset(code, issuer);
}

/** The asset's Stellar Asset Contract address on Testnet. */
export function sacAddress(code, issuer) {
  return classicAsset(code, issuer).contractId(NETWORK_PASSPHRASE);
}
