https://github.com/user-attachments/assets/9e6cf2f9-7212-4d00-bac0-5e3e3447e881

# Asset Guard

**Two Stellar assets can both be called `USDC`. Asset Guard is a Soroban contract that a deposit
receiver calls before it moves any token, so only the issuer it chose gets in.**

It does two things, with two different levels of trust:

| Question | How it is answered | Who you trust |
| --- | --- | --- |
| Is this the asset I mean, code **and** issuer? | The guard derives the Stellar Asset Contract address on-chain and compares | Nobody. It is ledger data |
| Can its issuer freeze or claw it back? | An attester reads the issuer's account flags and signs them; the guard applies your policy | The attester. Contracts cannot read account flags |

Everything here runs on **Stellar Testnet**. It is an unaudited hackathon prototype.

## The problem

A Stellar asset is identified by its code *and* its issuer, and codes are free for anyone to use.
The Stellar docs put it this way: ["asset codes often overlap"][docs-assets]. On Mainnet on
23 December 2026, Horizon listed **598 assets coded `USDC`**. One is Circle's
([address][circle]); of the other 597, 596 had at least one holder and 169 had 100 or more. Run
`node scripts/lookalikes.js` for today's numbers. Not all of those are scams, and many are dead,
but a contract or app that goes by the code alone cannot tell them apart.

The issuer is only half of it. An issuer with the [revocable flag][docs-flags] can freeze a
holder's balance, and Circle's issuer has that flag set on both Mainnet and Testnet. So "refuse any
flagged issuer" would refuse real USDC. Which flags are acceptable is a decision, and Asset Guard
makes each deployment state it.

**How strong is this evidence?** Weak to medium. The look-alikes are real and countable, but we
found no reported case of a Soroban contract being drained by one.

**Who it is for.** Developers of Soroban vaults, payment receivers, escrows and agent wallets that
expect specific classic assets and take a token address from the caller.

**When you do not need it.** If you accept exactly one asset and only care about identity, store its
contract address at deployment and compare. Asset Guard is for when you also want the configuration
to read as `code + issuer` rather than a pasted `C…` string, a stated flag policy checked against a
recent observation, and typed refusals.

## Check it yourself

All of this is on testnet, deployed from this source. Contract lifetimes were extended to about 120
days on 23 December 2026 (roughly 22 April 2027).

| Contract | Address |
| --- | --- |
| Guard for Circle's testnet USDC, allows `revocable` | [`CBDCZNQSLGGGZ5WLGH734BKSMKJIJBMTBUBIFDSRW7OY3X4ZVEJBXAU6`](https://stellar.expert/explorer/testnet/contract/CBDCZNQSLGGGZ5WLGH734BKSMKJIJBMTBUBIFDSRW7OY3X4ZVEJBXAU6) |
| Strict guard, same asset, allows no flag | [`CCCVUOKLL3MF3OV2FNTSU5T2Z3QEYGHJT4U3ATNXYL4DAYAKFHQIYWCN`](https://stellar.expert/explorer/testnet/contract/CCCVUOKLL3MF3OV2FNTSU5T2Z3QEYGHJT4U3ATNXYL4DAYAKFHQIYWCN) |
| Deposit receiver using the first guard | [`CAJYUJSIKME2RZXIFNMQC73KS7FXP76BKBEQ4DF4BZVOPGWCSLRUVUBT`](https://stellar.expert/explorer/testnet/contract/CAJYUJSIKME2RZXIFNMQC73KS7FXP76BKBEQ4DF4BZVOPGWCSLRUVUBT) |
| Ed25519 verifier | [`CAZKZVN6FDQPZXY535PDK4DHBBD3VDYEH4F2V7Q3FV7E7DFJP5OADPFG`](https://stellar.expert/explorer/testnet/contract/CAZKZVN6FDQPZXY535PDK4DHBBD3VDYEH4F2V7Q3FV7E7DFJP5OADPFG) |
| Circle testnet USDC (the asset, not ours) | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` |
| Our look-alike `USDC` | `CCGPAKDMXV2OPCXHPTCS4WAQV5F7GUU3UUKCIIABALKMOMGVAUVGMRIL` |

| What happened | Transaction | Result |
| --- | --- | --- |
| 5 real testnet USDC deposited through the guard | [`26d4119f…a27468a74`](https://stellar.expert/explorer/testnet/tx/26d4119f14e7aa6e508fed925a7c98f515bc2a3c67e806df5222f59a27468a74) | success |
| Look-alike `USDC` offered to the same receiver | [`5bf64d2d…ef4c959b`](https://stellar.expert/explorer/testnet/tx/5bf64d2d76bdfcb0b67a24492c9fea562f5eaf90c00502d99e15a1c5ef4c959b) | **failed: `WrongIssuer`** |
| Real USDC offered to the strict guard | [`97e23ba7…72ec8b`](https://stellar.expert/explorer/testnet/tx/97e23ba773ad4eace59e2e7891e972c1ee032950d175568030f6e9fbed72ec8b) | **failed: `RiskyAsset`** |
| 1 USDC withdrawn, no attestation needed | [`4aa8b57a…d294c362`](https://stellar.expert/explorer/testnet/tx/4aa8b57aa445be93eae1cdc04256a2440136859c924deee71f90b933d294c362) | success |
| Attester key rotated | [`9212ba91…36e66985`](https://stellar.expert/explorer/testnet/tx/9212ba915592d1bde69cfafa88e4b39cb5fa54647acfc8c89505fcff36e66985) | success |

The two refusals are real failed transactions in the ledger, not simulations. The explorer shows
that they failed; the error code is in the transaction's diagnostic events, which RPC servers keep
for only a few days. `npm run verify` reads it while it is there.

**Live page:** <https://dnxcore.github.io/asset-guard/> checks any code and issuer against the deployed
guard, with nothing to install.

## Run it

You need [Node](https://nodejs.org) 22.12 or newer. Checking the deployment and using the web page
need nothing else: no keys, funds or wallet.

```bash
npm ci
```

```bash
npm run verify
```

`verify` checks the deployed code, lifetimes, configuration and every transaction above against
testnet, and asks the live guard to refuse the look-alike.

```bash
npm run web
```

Open the address it prints (normally <http://localhost:5173>). Enter an asset code and issuer to see
its contract address, whether it is the guard's asset, its live issuer flags and the verdict. The
three example buttons cover accept, `WrongIssuer` and `RiskyAsset`.

### Build, test and deploy your own

This also needs [rustup](https://rustup.rs) and [Stellar CLI
30.0.1](https://developers.stellar.org/docs/tools/cli/install-cli). The Rust version and target are
pinned in `rust-toolchain.toml`.

```bash
npm run check
```

Formatting, Clippy, the contract build, Rust and JavaScript tests, the same behaviour against the
built WASM, and the web build. CI runs exactly this.

```bash
npm run demo
```

Creates testnet keys in `keys/` (ignored by git), funds them with Friendbot, deploys everything,
buys testnet USDC with XLM on the testnet DEX, deposits it, records both refusals, rotates the
attester and extends lifetimes. It takes a couple of minutes and writes `deployments/local.json`;
check it with `npm run verify -- deployments/local.json`.

After a testnet reset, `npm run redeploy` does the same and rewrites `deployments/testnet.json`,
which the web page and `verify` read. It depends on someone offering testnet USDC on the DEX again.

## Use it in your contract

```rust
use asset_guard_interface::{GuardClient, RiskReport};

pub fn deposit(env: Env, from: Address, offered: Address, amount: i128,
               report: RiskReport, signature: BytesN<64>) {
    from.require_auth();
    let guard: Address = env.storage().instance().get(&GUARD).unwrap(); // set in the constructor
    GuardClient::new(&env, &guard).check(&offered, &report, &signature); // aborts on refusal
    TokenClient::new(&env, &offered).transfer(&from, &env.current_contract_address(), &amount);
}
```

[`contracts/receiver`](contracts/receiver/src/lib.rs) is a complete minimal example. Its
withdrawals never call the guard, so a silent attester cannot trap funds.

Deploy your own guard with the constructor arguments `admin`, `code`, `issuer`, `allowed_flags`
(`1` required, `2` revocable, `4` clawback; add them up), `attester` (32-byte public key),
`max_age` (ledgers, 1 to 17,280) and `verifier`.

## The attester

The depositor's app needs a signed report to pass along with the deposit. The attester is a small
Node program that reads the guard's asset from the chain and the issuer's flags from Horizon, and
signs what it read. It has no option to sign flags you type in.

```bash
node attester/cli.js keygen keys/my-attester.secret
```

```bash
node attester/cli.js sign keys/my-attester.secret --guard CBDCZNQSLGGGZ5WLGH734BKSMKJIJBMTBUBIFDSRW7OY3X4ZVEJBXAU6
```

`serve` in place of `sign` answers `GET /attestation` on localhost with a fresh report. A key that
is not the guard's attester produces reports the guard refuses (the tool warns you). The admin
rotates the key with `set_attester`, which retires every report signed by the old one at once.

## How it works

`check(offered, report, signature)`, in order:

1. `offered` must be the address derived from the configured code and issuer, else `WrongIssuer`.
   Nothing else is looked at first.
2. The report must name this network, this guard and this asset (`InvalidReport`), and its ledger
   must be neither ahead (`FutureReport`) nor older than `max_age` (`StaleReport`).
3. The attester's Ed25519 signature over XDR of `("ASSET-GUARD-RISK-V2", report)` must verify, else
   `InvalidSignature`.
4. Every flag in the report must be allowed by the policy, else `RiskyAsset`.

The host's `ed25519_verify` traps on a bad signature, so the guard runs it in the tiny
[verifier](contracts/verifier/src/lib.rs) contract and catches the failure to return a typed error.
The Rust and JavaScript encodings of the signed bytes are pinned to one shared
[test vector](test-vectors/report.json).

| Error | Code | Error | Code |
| --- | ---: | --- | ---: |
| `WrongIssuer` | 1 | `StaleReport` | 5 |
| `InvalidConfig` | 2 | `RiskyAsset` | 6 |
| `InvalidReport` | 3 | `InvalidSignature` | 7 |
| `FutureReport` | 4 | | |

Asset, policy, freshness window, admin and verifier are fixed at deployment. Only the attester key
can change. Calls extend the contracts' own lifetime, so a guard in use is not archived.

## Trust model and limits

- **The issuer check needs no trust**, but it is only as good as the issuer address you configured.
  Take it from the issuer's own publication, not from a search for the code.
- **The flags are the attester's word.** It can lie, stop answering, or be misled by the Horizon
  server it reads. A signature shows who said something, not that it is true.
- **The admin can replace the attester**, so trust the admin as much as the attester.
- **Reports are replayable until they expire.** A caller can use any unexpired report, so a flag the
  issuer just turned on may go unnoticed for up to `max_age` ledgers (the demo uses 120, about ten
  minutes).
- **Account flags are not a balance's state.** They say what the issuer can do in general. Clawback,
  for example, applies to balances created while the flag was set ([docs][docs-flags]), and a flag
  can change after a deposit was accepted.
- **Not covered:** solvency, reserves, the peg, per-trustline authorization, or whether the issuer
  is who it claims to be.
- No hosted attester: the live page only reads testnet. Unaudited. Testnet only.

## Compared with existing work

| Project | What it does | Difference |
| --- | --- | --- |
| [Soroswap token list](https://github.com/soroswap/token-list) | Curated JSON of assets and contract addresses, checked when entries are added | An off-chain list for apps. A contract cannot read it |
| [SDF Tracked Assets](https://github.com/stellar/stellar-asset-list) and [StellarExpert lists](https://api.stellar.expert/explorer/public/asset-list/top50) ([SEP-42](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0042.md)) | Published asset lists for wallets and explorers; StellarExpert's Top 50 says its assets are not verified | Also off-chain. Good places to find an issuer before you pin it |
| [stellar-wrappers/asset-identity](https://github.com/stellar-wrappers/asset-identity) | TypeScript library that reads an asset's identity and issuer flags from Horizon | Read-only and server-side. Nothing is enforced inside a contract |

We know of no other on-chain guard for this, but we have not searched exhaustively. The building
block (deriving a SAC address from an asset) is a standard SDK call; what is added is the policy,
the attestation and its enforcement.

## Layout

| Path | Contents |
| --- | --- |
| `contracts/interface` | Types, errors and clients an integrator imports |
| `contracts/guard`, `verifier`, `receiver` | The three contracts; tests in `contracts/guard/tests` |
| `lib/` | JavaScript shared by the attester, scripts and web page |
| `attester/`, `web/`, `scripts/` | Attester, web checker, deploy and verify |

## Built at Stellar Hacks: Full Orbit

Built during the event's submission period, with AI coding assistance.

## License

[MIT](LICENSE)

[docs-assets]: https://developers.stellar.org/docs/learn/fundamentals/stellar-data-structures/assets
[docs-flags]: https://developers.stellar.org/docs/tokens/control-asset-access
[circle]: https://developers.circle.com/stablecoins/usdc-contract-addresses
