mod common;

use asset_guard::{AssetGuard, AssetGuardClient};
use common::{native_asset, new_issuer, sdk_sac, World};
use soroban_sdk::{
    address_payload::AddressPayload, testutils::Address as _, testutils::Ledger as _, Address,
    BytesN, Env, String,
};

fn expected_asset(world: &World, code: &str, issuer: &Address) -> Address {
    let env = &world.env;
    let guard = env.register(
        AssetGuard,
        (
            world.admin.clone(),
            String::from_str(env, code),
            issuer.clone(),
            0u32,
            BytesN::from_array(env, &[1; 32]),
            1u32,
            world.verifier.clone(),
        ),
    );
    AssetGuardClient::new(env, &guard).policy().asset
}

/// Our Asset XDR encoding must agree with the SDK's for both code widths.
#[test]
fn matches_the_sdk_for_short_and_long_codes() {
    let world = World::new();
    let (issuer, id) = new_issuer(&world.env);
    for code in ["A", "USDC", "usdc", "EURC1", "ABCDEFGHIJKL"] {
        assert_eq!(
            expected_asset(&world, code, &issuer),
            sdk_sac(&world.env, &native_asset(code, id.clone())),
            "{code}"
        );
    }
}

/// Circle's testnet USDC has a published Stellar Asset Contract address.
#[test]
fn derives_the_published_testnet_usdc_address() {
    const ISSUER: &str = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
    const SAC: &str = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
    let env = Env::default();
    let passphrase = soroban_sdk::Bytes::from_slice(&env, b"Test SDF Network ; September 2015");
    env.ledger()
        .set_network_id(env.crypto().sha256(&passphrase).to_array());
    let issuer = Address::from_str(&env, ISSUER);
    assert!(matches!(
        issuer.to_payload(),
        Some(AddressPayload::AccountIdPublicKeyEd25519(_))
    ));
    let guard = env.register(
        AssetGuard,
        (
            Address::generate(&env),
            String::from_str(&env, "USDC"),
            issuer,
            0u32,
            BytesN::from_array(&env, &[1; 32]),
            1u32,
            Address::generate(&env),
        ),
    );
    assert_eq!(
        AssetGuardClient::new(&env, &guard).policy().asset,
        Address::from_str(&env, SAC)
    );
}
