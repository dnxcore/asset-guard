//! The same behaviour against the built WASM, not the native code. Ignored by
//! default because it needs `stellar contract build` first:
//!
//! ```text
//! stellar contract build && cargo test --test wasm -- --ignored
//! ```
mod common;

use asset_guard::{AssetGuardClient, GuardError};
use asset_guard_receiver::ReceiverClient;
use common::{key, public, World, MAX_AGE};
use soroban_sdk::{
    testutils::Address as _,
    token::{StellarAssetClient, TokenClient},
    Address, BytesN, String,
};

fn wasm(name: &str) -> Vec<u8> {
    let path = format!(
        "{}/../../target/wasm32v1-none/release/{name}.wasm",
        env!("CARGO_MANIFEST_DIR")
    );
    std::fs::read(&path).unwrap_or_else(|error| panic!("{path}: {error}"))
}

#[test]
#[ignore = "needs the built WASM"]
fn built_contracts_accept_and_refuse() {
    let world = World::new();
    let env = &world.env;
    env.mock_all_auths();
    let verifier = env.register(wasm("asset_guard_verifier").as_slice(), ());
    let guard = env.register(
        wasm("asset_guard").as_slice(),
        (
            world.admin.clone(),
            String::from_str(env, "USDC"),
            world.issuer.clone(),
            2u32,
            public(env, &world.key),
            MAX_AGE,
            verifier,
        ),
    );
    let receiver = env.register(wasm("asset_guard_receiver").as_slice(), (guard.clone(),));
    let user = Address::generate(env);
    StellarAssetClient::new(env, &world.asset).mint(&user, &100);

    let client = AssetGuardClient::new(env, &guard);
    assert_eq!(client.policy().asset, world.asset);
    let mut report = world.report(2);
    report.guard = guard;
    let signature = world.sign(&world.key, &report);
    ReceiverClient::new(env, &receiver).deposit(&user, &world.asset, &40, &report, &signature);
    assert_eq!(TokenClient::new(env, &world.asset).balance(&receiver), 40);

    assert_eq!(
        client.try_check(&world.lookalike, &report, &signature),
        Err(Ok(GuardError::WrongIssuer))
    );
    // The host traps inside the verifier; the guard must turn that into a code.
    for bad in [
        world.sign(&key(8), &report),
        BytesN::from_array(env, &[0xff; 64]),
    ] {
        assert_eq!(
            client.try_check(&world.asset, &report, &bad),
            Err(Ok(GuardError::InvalidSignature))
        );
    }
}
