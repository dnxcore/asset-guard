//! What an integrator needs to call Asset Guard: the report type, the error
//! codes and a client. It exports no contract functions of its own.
#![no_std]

use soroban_sdk::{
    contractclient, contracterror, contracttype, xdr::ToXdr as _, Address, Bytes, BytesN, Env,
    String,
};

/// Issuer flag bits used in reports and policies.
pub const AUTH_REQUIRED: u32 = 0b001;
pub const AUTH_REVOCABLE: u32 = 0b010;
pub const AUTH_CLAWBACK_ENABLED: u32 = 0b100;
pub const ALL_FLAGS: u32 = AUTH_REQUIRED | AUTH_REVOCABLE | AUTH_CLAWBACK_ENABLED;

/// Separates report signatures from anything else the key might sign.
pub const SIGNING_DOMAIN: &str = "ASSET-GUARD-RISK-V2";

#[contracterror]
#[repr(u32)]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum GuardError {
    /// The offered contract is not the configured asset.
    WrongIssuer = 1,
    /// Bad constructor input, or the configuration is missing.
    InvalidConfig = 2,
    /// The report is for another network, guard or asset, or is malformed.
    InvalidReport = 3,
    /// The report's ledger is ahead of the current ledger.
    FutureReport = 4,
    /// The report is older than the freshness window.
    StaleReport = 5,
    /// The issuer has a flag this deployment does not allow.
    RiskyAsset = 6,
    /// The signature is not the current attester's signature over the report.
    InvalidSignature = 7,
}

/// An attester's statement about the issuer's account flags at one ledger.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RiskReport {
    pub network: BytesN<32>,
    pub guard: Address,
    pub asset: Address,
    pub observed_ledger: u32,
    /// The flags the issuer account has set (`AUTH_*` bits).
    pub flags: u32,
}

impl RiskReport {
    /// The exact bytes an attester signs: XDR of `(SIGNING_DOMAIN, report)`.
    pub fn signing_bytes(&self, env: &Env) -> Bytes {
        (String::from_str(env, SIGNING_DOMAIN), self.clone()).to_xdr(env)
    }
}

/// A guard's configuration, readable by anyone.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Policy {
    pub admin: Address,
    pub code: String,
    pub issuer: Address,
    pub asset: Address,
    pub allowed_flags: u32,
    pub attester: BytesN<32>,
    pub max_age: u32,
    pub verifier: Address,
}

#[contractclient(name = "GuardClient")]
pub trait Guard {
    fn policy(env: Env) -> Result<Policy, GuardError>;
    fn check(
        env: Env,
        offered: Address,
        report: RiskReport,
        signature: BytesN<64>,
    ) -> Result<(), GuardError>;
}

#[contractclient(name = "VerifierClient")]
pub trait Verifier {
    fn verify(env: Env, public_key: BytesN<32>, message: Bytes, signature: BytesN<64>);
}
