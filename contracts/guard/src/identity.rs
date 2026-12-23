use soroban_sdk::{address_payload::AddressPayload, Address, Bytes, Env, String};

/// Bare classic Asset XDR, not an ScVal-wrapped byte string.
pub fn asset_xdr(env: &Env, code: &String, issuer: &Address) -> Option<Bytes> {
    let n = code.len() as usize;
    if !(1..=12).contains(&n) {
        return None;
    }
    let mut chars = [0u8; 12];
    code.copy_into_slice(&mut chars[..n]);
    if !chars[..n].iter().all(u8::is_ascii_alphanumeric) {
        return None;
    }
    let AddressPayload::AccountIdPublicKeyEd25519(key) = issuer.to_payload()? else {
        return None;
    };

    // Asset discriminant, fixed-width code, zero ED25519 discriminant, public key.
    let w = if n <= 4 { 4 } else { 12 };
    let mut wire = [0u8; 52];
    wire[3] = if w == 4 { 1 } else { 2 };
    wire[4..4 + w].copy_from_slice(&chars[..w]);
    wire[8 + w..40 + w].copy_from_slice(&key.to_array());
    Some(Bytes::from_slice(env, &wire[..40 + w]))
}

pub fn expected_sac(env: &Env, code: &String, issuer: &Address) -> Option<Address> {
    let asset = asset_xdr(env, code, issuer)?;
    Some(env.deployer().with_stellar_asset(asset).deployed_address())
}
