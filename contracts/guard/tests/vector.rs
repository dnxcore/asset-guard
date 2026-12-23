//! One fixed report, signed bytes and signature, shared with the JavaScript
//! attester (`test/report.test.js`) so the two encodings cannot drift apart.
mod common;

use asset_guard::RiskReport;
use common::{key, public};
use ed25519_dalek::Signer;
use soroban_sdk::{address_payload::AddressPayload, Address, BytesN, Env};

const VECTOR: &str = include_str!("../../../test-vectors/report.json");

fn field(name: &str) -> &str {
    let start = VECTOR.find(&format!("\"{name}\": \"")).unwrap() + name.len() + 5;
    VECTOR[start..].split('"').next().unwrap()
}

fn hex(bytes: impl IntoIterator<Item = u8>) -> String {
    bytes
        .into_iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

#[test]
fn signed_bytes_match_the_shared_vector() {
    let env = Env::default();
    let contract = |byte: u8| {
        Address::from_payload(
            &env,
            AddressPayload::ContractIdHash(BytesN::from_array(&env, &[byte; 32])),
        )
    };
    let report = RiskReport {
        network: BytesN::from_array(&env, &[0x33; 32]),
        guard: contract(0x11),
        asset: contract(0x22),
        observed_ledger: 100,
        flags: 2,
    };
    let bytes: Vec<u8> = report.signing_bytes(&env).iter().collect();
    let signer = key(7);
    assert_eq!(hex(bytes.iter().copied()), field("signing_bytes"));
    assert_eq!(hex(signer.sign(&bytes).to_bytes()), field("signature"));
    assert_eq!(hex(public(&env, &signer).to_array()), field("public_key"));
}
