import { Keypair } from '@stellar/stellar-sdk';
import record from '../deployments/testnet.json';
import { sacAddress } from '../lib/asset.js';
import { readPolicy, server, simulateCheck } from '../lib/chain.js';
import { EXPLORER_URL } from '../lib/config.js';
import { FLAGS } from '../lib/flags.js';
import { observeIssuer } from '../lib/horizon.js';
import { networkId, signReport } from '../lib/report.js';
import { verdict } from '../lib/verdict.js';

const $ = (id) => document.getElementById(id);
const form = $('form');
const { asset, lookalike, contracts, transactions } = record;

const EXAMPLES = {
  real: { ...asset, guard: contracts.guard.id },
  fake: { ...lookalike, guard: contracts.guard.id },
  strict: { ...asset, guard: contracts.strictGuard.id },
};

/** Builds an element; strings are always inserted as text, never as HTML. */
function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

const link = (path, text) =>
  el('a', { href: `${EXPLORER_URL}/${path}`, target: '_blank', rel: 'noreferrer' }, text);

function row(term, ...definition) {
  return [el('dt', {}, term), el('dd', {}, ...definition)];
}

function showVerdict(kind, title, detail) {
  $('verdict').className = `verdict ${kind}`;
  $('verdict').replaceChildren(el('strong', {}, title), el('span', {}, detail));
}

function showFlags(seen, allowed, problem) {
  if (!seen) {
    $('flags').replaceChildren(el('p', {}, `Could not read them: ${problem}`));
    return;
  }
  const rows = FLAGS.map(({ bit, label }) => {
    const on = Boolean(seen.flags & bit);
    const tolerated = Boolean(allowed & bit);
    return el(
      'tr',
      { className: on && !tolerated ? 'bad' : '' },
      el('td', {}, label),
      el('td', {}, on ? 'on' : 'off'),
      el('td', {}, tolerated ? 'allowed' : 'not allowed'),
    );
  });
  const head = el(
    'tr',
    {},
    ...['Flag', 'Issuer has it', 'This guard'].map((text) => el('th', {}, text)),
  );
  $('flags').replaceChildren(
    el('table', {}, el('thead', {}, head), el('tbody', {}, ...rows)),
    el(
      'p',
      { className: 'hint' },
      `Read from Horizon at ledger ${seen.ledger}.`,
      seen.homeDomain ? ` Issuer home domain (self-declared): ${seen.homeDomain}.` : '',
    ),
  );
}

/**
 * Puts the offered address to the deployed guard. This page holds no attester
 * key, so it signs with a random one that the guard must reject. The guard
 * checks the address before the signature, which is what the answer shows.
 */
async function askContract(guard, offered, flags) {
  const report = {
    network: networkId(),
    guard,
    asset: offered,
    observed_ledger: (await server.getLatestLedger()).sequence,
    flags,
  };
  const answer = await simulateCheck(guard, offered, report, signReport(Keypair.random(), report));
  if (answer.error === 'WrongIssuer') {
    return 'Simulated check() returns WrongIssuer: the contract itself refuses this address.';
  }
  if (answer.error === 'InvalidSignature') {
    return 'Simulated check() gets past the address test and stops at InvalidSignature, as it should: this page holds no attester key.';
  }
  return `Simulated check() returns ${answer.error ?? 'success'}.`;
}

let latest = 0;

async function run() {
  const mine = (latest += 1);
  const { code, issuer, guard } = Object.fromEntries(
    [...new FormData(form)].map(([key, value]) => [key, value.trim()]),
  );
  $('result').hidden = false;
  $('submit').disabled = true;
  showVerdict('pending', 'Checking…', 'Reading the guard and the issuer from testnet.');
  for (const id of ['identity', 'flags', 'chain']) $(id).replaceChildren();

  try {
    const offered = sacAddress(code, issuer);
    $('identity').replaceChildren(
      ...row(`Contract address of ${code}`, link(`contract/${offered}`, offered)),
    );
    const policy = await readPolicy(guard).catch(() => {
      throw new Error('That guard contract could not be read. Is it an Asset Guard on testnet?');
    });
    const [seen, problem] = await observeIssuer(issuer).then(
      (value) => [value, null],
      (error) => [null, error.message],
    );
    if (mine !== latest) return;

    const matches = offered === policy.asset;
    $('identity').append(
      ...row(
        `Guard accepts only ${policy.code}`,
        link(`contract/${policy.asset}`, policy.asset),
        el('div', { className: 'hint' }, `issued by ${policy.issuer}`),
      ),
      ...row('Same contract?', matches ? 'Yes' : 'No — same or similar name, different asset'),
    );
    showFlags(seen, policy.allowed_flags, problem);

    if (matches && !seen) {
      showVerdict('pending', 'Undecided', 'The address matches, but the flags could not be read.');
    } else {
      const decision = verdict({
        offered,
        expected: policy.asset,
        flags: seen?.flags ?? 0,
        allowedFlags: policy.allowed_flags,
      });
      if (decision.accepted) {
        showVerdict(
          'good',
          'Accepted',
          'Configured issuer, and every flag it has is allowed by this guard.',
        );
      } else if (decision.error === 'WrongIssuer') {
        showVerdict('bad', 'Refused: WrongIssuer', `This is not the ${policy.code} this guard accepts.`);
      } else {
        showVerdict(
          'bad',
          'Refused: RiskyAsset',
          `Right issuer, but it has ${decision.disallowed.join(', ')}, which this guard does not allow.`,
        );
      }
    }
    $('chain').textContent = 'Asking…';
    const answer = await askContract(guard, offered, seen?.flags ?? 0);
    if (mine === latest) $('chain').textContent = answer;
  } catch (error) {
    if (mine !== latest) return;
    showVerdict('pending', 'Could not check', error.message);
    $('chain').textContent = '';
  } finally {
    if (mine === latest) $('submit').disabled = false;
  }
}

function fill({ code, issuer, guard }) {
  form.elements.code.value = code;
  form.elements.issuer.value = issuer;
  form.elements.guard.value = guard;
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  run();
});
for (const button of document.querySelectorAll('[data-example]')) {
  button.addEventListener('click', () => {
    fill(EXAMPLES[button.dataset.example]);
    run();
  });
}

const EVIDENCE = [
  ['deposit', '5 USDC deposited through the guard'],
  ['refusedLookalike', 'Look-alike USDC refused: WrongIssuer'],
  ['refusedStrictPolicy', 'Real USDC refused by the strict guard: RiskyAsset'],
  ['rotateAttester', 'Attester key rotated'],
  ['withdraw', '1 USDC withdrawn'],
];
$('evidence').replaceChildren(
  ...EVIDENCE.map(([name, text]) =>
    el('li', {}, `${text} · `, link(`tx/${transactions[name].hash}`, 'transaction')),
  ),
);

fill(EXAMPLES.real);
