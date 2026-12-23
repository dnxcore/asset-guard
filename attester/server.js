// The smallest service a depositor's app needs: GET /attestation returns a fresh
// signed report for the one guard this attester serves.
import { createServer } from 'node:http';

export function attestationServer(produce) {
  return createServer(async (request, response) => {
    const reply = (status, body) => {
      response.writeHead(status, {
        'content-type': 'application/json',
        'access-control-allow-origin': '*',
        'cache-control': 'no-store',
      });
      response.end(JSON.stringify(body));
    };
    if (request.method !== 'GET' || request.url !== '/attestation') {
      reply(404, { error: 'use GET /attestation' });
      return;
    }
    try {
      const { report, signature } = await produce();
      reply(200, { report, signature });
    } catch (error) {
      console.error(error.message);
      // Fail closed, and do not echo internals to the caller.
      reply(503, { error: 'the issuer could not be observed; no report was signed' });
    }
  });
}
