//! Asset Guard: a deposit receiver calls `check` before moving a token.
//!
//! The issuer part is a ledger fact: the Stellar Asset Contract address is
//! derived on-chain from code and issuer. The flag part is not: contracts cannot
//! read account flags, so an attester signs what it observed.
#![no_std]

mod identity;

pub use asset_guard_interface::{GuardError, Policy, RiskReport};
use asset_guard_interface::{VerifierClient, ALL_FLAGS};
use soroban_sdk::{
    contract, contractevent, contractimpl, panic_with_error, symbol_short, Address, BytesN, Env,
    String, Symbol,
};

const DAY: u32 = 17_280; // ledgers, at about 5 s each
const MAX_MAX_AGE: u32 = DAY;
const POLICY: Symbol = symbol_short!("POLICY");

/// The admin replaced the attester key; older reports stop verifying.
#[contractevent]
pub struct AttesterSet {
    pub attester: BytesN<32>,
}

#[contract]
pub struct AssetGuard;

#[contractimpl]
impl AssetGuard {
    /// Pin the asset and the policy. Everything except the attester is final.
    ///
    /// `allowed_flags` lists the issuer flags this deployment tolerates;
    /// `max_age` is how many ledgers a report stays usable.
    #[allow(clippy::too_many_arguments)]
    pub fn __constructor(
        env: Env,
        admin: Address,
        code: String,
        issuer: Address,
        allowed_flags: u32,
        attester: BytesN<32>,
        max_age: u32,
        verifier: Address,
    ) {
        if allowed_flags & !ALL_FLAGS != 0
            || attester.to_array() == [0; 32]
            || !(1..=MAX_MAX_AGE).contains(&max_age)
        {
            panic_with_error!(&env, GuardError::InvalidConfig);
        }
        let Some(asset) = identity::expected_sac(&env, &code, &issuer) else {
            panic_with_error!(&env, GuardError::InvalidConfig);
        };
        save(
            &env,
            &Policy {
                admin,
                code,
                issuer,
                asset,
                allowed_flags,
                attester,
                max_age,
                verifier,
            },
        );
    }

    /// The configuration, including the derived asset address.
    pub fn policy(env: Env) -> Result<Policy, GuardError> {
        env.storage()
            .instance()
            .get(&POLICY)
            .ok_or(GuardError::InvalidConfig)
    }

    /// Succeeds only for the configured asset with a fresh, correctly signed
    /// report whose flags are all allowed. Moves nothing.
    ///
    /// The address is checked first, so a look-alike asset is refused as
    /// `WrongIssuer` whatever report comes with it.
    pub fn check(
        env: Env,
        offered: Address,
        report: RiskReport,
        signature: BytesN<64>,
    ) -> Result<(), GuardError> {
        let policy = Self::policy(env.clone())?;
        if offered != policy.asset {
            return Err(GuardError::WrongIssuer);
        }
        if report.network != env.ledger().network_id()
            || report.guard != env.current_contract_address()
            || report.asset != offered
            || report.observed_ledger == 0
            || report.flags & !ALL_FLAGS != 0
        {
            return Err(GuardError::InvalidReport);
        }
        let age = env
            .ledger()
            .sequence()
            .checked_sub(report.observed_ledger)
            .ok_or(GuardError::FutureReport)?;
        if age > policy.max_age {
            return Err(GuardError::StaleReport);
        }
        let verified = VerifierClient::new(&env, &policy.verifier).try_verify(
            &policy.attester,
            &report.signing_bytes(&env),
            &signature,
        );
        if !matches!(verified, Ok(Ok(()))) {
            return Err(GuardError::InvalidSignature);
        }
        if report.flags & !policy.allowed_flags != 0 {
            return Err(GuardError::RiskyAsset);
        }
        extend(&env);
        Ok(())
    }

    /// Rotate the attester key. Requires the admin.
    pub fn set_attester(env: Env, attester: BytesN<32>) -> Result<(), GuardError> {
        let mut policy = Self::policy(env.clone())?;
        policy.admin.require_auth();
        if attester.to_array() == [0; 32] {
            return Err(GuardError::InvalidConfig);
        }
        policy.attester = attester.clone();
        save(&env, &policy);
        AttesterSet { attester }.publish(&env);
        Ok(())
    }
}

fn save(env: &Env, policy: &Policy) {
    env.storage().instance().set(&POLICY, policy);
    extend(env);
}

/// Keeps the instance and code live for about 120 days of continued use.
fn extend(env: &Env) {
    env.storage().instance().extend_ttl(100 * DAY, 120 * DAY);
}
