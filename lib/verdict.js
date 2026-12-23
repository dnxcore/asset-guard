import { flagNames } from './flags.js';

/**
 * What a guard would decide, in the order the contract decides it: address
 * first, then flags.
 */
export function verdict({ offered, expected, flags, allowedFlags }) {
  if (offered !== expected) {
    return { accepted: false, error: 'WrongIssuer', disallowed: [] };
  }
  const disallowed = flagNames(flags & ~allowedFlags);
  return disallowed.length
    ? { accepted: false, error: 'RiskyAsset', disallowed }
    : { accepted: true, error: null, disallowed };
}
