//! A local Soroban host with a real guard, verifier and Stellar Asset Contracts.
#![allow(dead_code)]

use asset_guard::{AssetGuard, AssetGuardClient, RiskReport};
use asset_guard_interface::{AUTH_CLAWBACK_ENABLED, AUTH_REVOCABLE};
use asset_guard_verifier::Ed25519Verifier;
use ed25519_dalek::{Signer, SigningKey};
use soroban_sdk::{
    testutils::{Address as _, Ledger as _},
    xdr, Address, Bytes, BytesN, Env, String,
};

pub const NOW: u32 = 1_000;
pub const MAX_AGE: u32 = 10;

pub struct World {
    pub env: Env,
    pub admin: Address,
    pub verifier: Address,
    pub key: SigningKey,
    /// The `USDC` the guard is configured for.
    pub asset: Address,
    /// Another asset that also calls itself `USDC`.
    pub lookalike: Address,
    pub issuer: Address,
    pub guard: Address,
}

pub fn key(byte: u8) -> SigningKey {
    SigningKey::from_bytes(&[byte; 32])
}

pub fn public(env: &Env, key: &SigningKey) -> BytesN<32> {
    BytesN::from_array(env, &key.verifying_key().to_bytes())
}

/// A real issuer account in the local ledger.
pub fn new_issuer(env: &Env) -> (Address, xdr::AccountId) {
    let fixture = env.register_stellar_asset_contract_v2(Address::generate(env));
    let issuer = fixture.issuer().address();
    match fixture.asset() {
        xdr::Asset::CreditAlphanum4(asset) => (issuer, asset.issuer),
        other => panic!("unexpected fixture asset {other:?}"),
    }
}

pub fn native_asset(code: &str, issuer: xdr::AccountId) -> xdr::Asset {
    let mut bytes = [0; 12];
    bytes[..code.len()].copy_from_slice(code.as_bytes());
    if code.len() <= 4 {
        xdr::Asset::CreditAlphanum4(xdr::AlphaNum4 {
            asset_code: xdr::AssetCode4(bytes[..4].try_into().unwrap()),
            issuer,
        })
    } else {
        xdr::Asset::CreditAlphanum12(xdr::AlphaNum12 {
            asset_code: xdr::AssetCode12(bytes),
            issuer,
        })
    }
}

/// The address the SDK itself derives for an asset, without using our encoder.
pub fn sdk_sac(env: &Env, asset: &xdr::Asset) -> Address {
    let raw = xdr::WriteXdr::to_xdr(asset, xdr::Limits::none()).unwrap();
    env.deployer()
        .with_stellar_asset(Bytes::from_slice(env, &raw))
        .deployed_address()
}

/// Deploys the SAC of `code:issuer` in the local host.
pub fn deploy_sac(env: &Env, host: &Address, code: &str, issuer: xdr::AccountId) -> Address {
    let raw = xdr::WriteXdr::to_xdr(&native_asset(code, issuer), xdr::Limits::none()).unwrap();
    env.as_contract(host, || {
        env.deployer()
            .with_stellar_asset(Bytes::from_slice(env, &raw))
            .deploy()
    })
}

impl World {
    /// Allows revocable and clawback, as a deployment for Circle's USDC might.
    pub fn new() -> Self {
        Self::with_policy(AUTH_REVOCABLE | AUTH_CLAWBACK_ENABLED)
    }

    pub fn with_policy(allowed_flags: u32) -> Self {
        let env = Env::default();
        env.ledger().set_sequence_number(NOW);
        let admin = Address::generate(&env);
        let verifier = env.register(Ed25519Verifier, ());
        let key = key(7);
        let (issuer, issuer_id) = new_issuer(&env);
        let (_, other_id) = new_issuer(&env);
        let asset = deploy_sac(&env, &verifier, "USDC", issuer_id);
        let lookalike = deploy_sac(&env, &verifier, "USDC", other_id);
        let guard = env.register(
            AssetGuard,
            (
                admin.clone(),
                String::from_str(&env, "USDC"),
                issuer.clone(),
                allowed_flags,
                public(&env, &key),
                MAX_AGE,
                verifier.clone(),
            ),
        );
        Self {
            env,
            admin,
            verifier,
            key,
            asset,
            lookalike,
            issuer,
            guard,
        }
    }

    pub fn client(&self) -> AssetGuardClient<'_> {
        AssetGuardClient::new(&self.env, &self.guard)
    }

    pub fn report(&self, flags: u32) -> RiskReport {
        RiskReport {
            network: self.env.ledger().network_id(),
            guard: self.guard.clone(),
            asset: self.asset.clone(),
            observed_ledger: self.env.ledger().sequence(),
            flags,
        }
    }

    pub fn sign(&self, key: &SigningKey, report: &RiskReport) -> BytesN<64> {
        let bytes: std::vec::Vec<u8> = report.signing_bytes(&self.env).iter().collect();
        BytesN::from_array(&self.env, &key.sign(&bytes).to_bytes())
    }
}

extern crate std;
