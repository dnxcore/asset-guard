/** Bit values match `contracts/interface`. They are not Stellar's own flag mask. */
export const FLAGS = [
  { bit: 1, key: 'auth_required', label: 'Authorization required' },
  { bit: 2, key: 'auth_revocable', label: 'Revocable (issuer can freeze)' },
  { bit: 4, key: 'auth_clawback_enabled', label: 'Clawback enabled' },
];

export const ALL_FLAGS = 7;

/**
 * Turns Horizon's `flags` object into the report bit mask. A missing value is an
 * error, never "off".
 */
export function flagMask(horizonFlags) {
  return FLAGS.reduce((mask, { bit, key }) => {
    if (typeof horizonFlags?.[key] !== 'boolean') {
      throw new Error(`Horizon did not report ${key}`);
    }
    return horizonFlags[key] ? mask | bit : mask;
  }, 0);
}

export function flagNames(mask) {
  return FLAGS.filter(({ bit }) => mask & bit).map(({ key }) => key);
}

export function describeFlags(mask) {
  return flagNames(mask).join(', ') || 'none';
}
