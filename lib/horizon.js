import { HORIZON_URL } from './config.js';
import { flagMask } from './flags.js';

async function getJson(url) {
  const response = await fetch(url, { headers: { accept: 'application/json' } });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Horizon answered ${response.status} for ${url}`);
  return response.json();
}

/**
 * Reads an issuer's live account flags.
 *
 * The ledger number is read first, so it is never newer than the flags: the
 * freshness window starts no later than the observation really happened.
 */
export async function observeIssuer(issuer, horizonUrl = HORIZON_URL) {
  const root = await getJson(`${horizonUrl}/`);
  const account = await getJson(`${horizonUrl}/accounts/${encodeURIComponent(issuer)}`);
  if (!account) throw new Error('No account exists for this issuer on Testnet.');
  return {
    ledger: root.history_latest_ledger,
    flags: flagMask(account.flags),
    homeDomain: account.home_domain ?? null,
  };
}
