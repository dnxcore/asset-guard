#!/usr/bin/env node
// The attester: reads an issuer's live flags from Horizon and signs them.
import { parseArgs } from 'node:util';
import { attest } from '../lib/attest.js';
import { describeFlags } from '../lib/flags.js';
import { createKey, loadKey } from '../lib/keys.js';
import { toHex } from '../lib/report.js';
import { attestationServer } from './server.js';

const USAGE = `usage:
  node attester/cli.js keygen <key-file>            create an attester key
  node attester/cli.js public <key-file>            print its public key (hex)
  node attester/cli.js sign <key-file> --guard C…   sign the issuer's current flags
  node attester/cli.js serve <key-file> --guard C…  serve GET /attestation on localhost
                                                    (--port, default 8787)

"sign" prints JSON whose "report" and "signature" go straight into a guard's
check(), for example as the Stellar CLI's --report and --signature.`;

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { guard: { type: 'string' }, port: { type: 'string', default: '8787' } },
  });
  const [command, keyFile] = positionals;
  if (command === 'keygen' && keyFile) {
    console.log(toHex(createKey(keyFile).rawPublicKey()));
  } else if (command === 'public' && keyFile) {
    console.log(toHex(loadKey(keyFile).rawPublicKey()));
  } else if (command === 'sign' && keyFile && values.guard) {
    const { report, signature, isCurrentAttester } = await attest(values.guard, loadKey(keyFile));
    if (!isCurrentAttester) {
      console.error('warning: this key is not the guard’s current attester; the report will be refused');
    }
    console.error(`issuer flags at ledger ${report.observed_ledger}: ${describeFlags(report.flags)}`);
    console.log(JSON.stringify({ report, signature }, null, 2));
  } else if (command === 'serve' && keyFile && values.guard) {
    const signer = loadKey(keyFile);
    const server = attestationServer(() => attest(values.guard, signer));
    server.listen(Number(values.port), '127.0.0.1', () => {
      console.error(`attesting for ${values.guard} on http://127.0.0.1:${values.port}/attestation`);
    });
  } else {
    throw new Error(USAGE);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
