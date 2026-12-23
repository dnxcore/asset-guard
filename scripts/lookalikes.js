// Counts the assets on Stellar Mainnet that share one code. Read-only: it only
// queries public Horizon. This is where the README's figure comes from.
//
//   node scripts/lookalikes.js [CODE]
const code = process.argv[2] ?? 'USDC';
const circle = 'GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN';

const rows = [];
let url = `https://horizon.stellar.org/assets?asset_code=${encodeURIComponent(code)}&limit=200`;
for (;;) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Horizon answered ${response.status}`);
  const page = await response.json();
  const records = page._embedded.records;
  if (!records.length) break;
  rows.push(...records);
  url = page._links.next.href;
}

const holders = (row) => row.accounts.authorized;
const others = code === 'USDC' ? rows.filter((row) => row.asset_issuer !== circle) : rows;
console.log(`${new Date().toISOString().slice(0, 10)}: Stellar Mainnet assets with code ${code}`);
console.log(`  issuers in total:                 ${rows.length}`);
if (code === 'USDC') console.log(`  issuers other than Circle:        ${others.length}`);
console.log(`  of those, with a holder:          ${others.filter((r) => holders(r) > 0).length}`);
console.log(`  of those, with 100 or more:       ${others.filter((r) => holders(r) >= 100).length}`);
