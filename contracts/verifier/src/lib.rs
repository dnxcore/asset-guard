//! The host's `ed25519_verify` traps on a bad signature, and a contract cannot
//! catch a trap in its own frame. Running it in a separate contract lets the
//! guard call it with `try_verify` and return a typed error instead.
#![no_std]

use soroban_sdk::{contract, contractimpl, Bytes, BytesN, Env};

const DAY: u32 = 17_280; // ledgers, at about 5 s each

#[contract]
pub struct Ed25519Verifier;

#[contractimpl]
impl Ed25519Verifier {
    /// Returns normally only if `signature` is valid for `message`.
    pub fn verify(env: Env, public_key: BytesN<32>, message: Bytes, signature: BytesN<64>) {
        env.crypto()
            .ed25519_verify(&public_key, &message, &signature);
        env.storage().instance().extend_ttl(100 * DAY, 120 * DAY);
    }
}
