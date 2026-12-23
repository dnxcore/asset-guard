mod common;

use asset_guard::{AssetGuard, GuardError, RiskReport};
use asset_guard_interface::{AUTH_CLAWBACK_ENABLED, AUTH_REQUIRED, AUTH_REVOCABLE};
use common::{key, public, World, MAX_AGE};
use soroban_sdk::{
    testutils::{Address as _, Ledger as _, MockAuth, MockAuthInvoke},
    Address, BytesN, IntoVal, String,
};

/// Signs `report` with the current attester and returns what `check` said.
fn check(world: &World, offered: &Address, report: &RiskReport) -> Result<(), GuardError> {
    let signature = world.sign(&world.key, report);
    match world.client().try_check(offered, report, &signature) {
        Ok(_) => Ok(()),
        Err(Ok(error)) => Err(error),
        Err(Err(host)) => panic!("expected a typed error, got {host:?}"),
    }
}

#[test]
fn accepts_the_configured_asset_with_allowed_flags() {
    let world = World::new();
    for flags in [0, AUTH_REVOCABLE, AUTH_REVOCABLE | AUTH_CLAWBACK_ENABLED] {
        assert_eq!(check(&world, &world.asset, &world.report(flags)), Ok(()));
    }
}

#[test]
fn refuses_a_lookalike_before_reading_the_report() {
    let world = World::new();
    let report = world.report(0);
    assert_eq!(
        check(&world, &world.lookalike, &report),
        Err(GuardError::WrongIssuer)
    );
    let garbage = BytesN::from_array(&world.env, &[9; 64]);
    assert_eq!(
        world
            .client()
            .try_check(&world.lookalike, &report, &garbage),
        Err(Ok(GuardError::WrongIssuer))
    );
}

#[test]
fn refuses_flags_outside_the_policy() {
    let strict = World::with_policy(0);
    assert_eq!(
        check(&strict, &strict.asset, &strict.report(AUTH_REVOCABLE)),
        Err(GuardError::RiskyAsset)
    );
    assert_eq!(check(&strict, &strict.asset, &strict.report(0)), Ok(()));

    let world = World::new();
    assert_eq!(
        check(&world, &world.asset, &world.report(AUTH_REQUIRED)),
        Err(GuardError::RiskyAsset)
    );
}

#[test]
fn refuses_a_report_for_something_else() {
    let world = World::new();
    let base = world.report(0);
    let other = Address::generate(&world.env);
    let cases = [
        RiskReport {
            network: BytesN::from_array(&world.env, &[1; 32]),
            ..base.clone()
        },
        RiskReport {
            guard: other.clone(),
            ..base.clone()
        },
        RiskReport {
            asset: other,
            ..base.clone()
        },
        RiskReport {
            observed_ledger: 0,
            ..base.clone()
        },
        RiskReport { flags: 8, ..base },
    ];
    for report in cases {
        assert_eq!(
            check(&world, &world.asset, &report),
            Err(GuardError::InvalidReport),
            "{report:?}"
        );
    }
}

#[test]
fn freshness_window_is_inclusive() {
    let world = World::new();
    let report = world.report(0);
    let observed = report.observed_ledger;

    world.env.ledger().set_sequence_number(observed + MAX_AGE);
    assert_eq!(check(&world, &world.asset, &report), Ok(()));

    world
        .env
        .ledger()
        .set_sequence_number(observed + MAX_AGE + 1);
    assert_eq!(
        check(&world, &world.asset, &report),
        Err(GuardError::StaleReport)
    );

    world.env.ledger().set_sequence_number(observed - 1);
    assert_eq!(
        check(&world, &world.asset, &report),
        Err(GuardError::FutureReport)
    );
}

#[test]
fn a_bad_signature_is_a_typed_error_not_a_trap() {
    let world = World::new();
    let report = world.report(AUTH_REVOCABLE);
    let wrong_key = world.sign(&key(8), &report);
    let signed_clear_flags = world.sign(&world.key, &world.report(0));
    let garbage = BytesN::from_array(&world.env, &[0xff; 64]);
    for signature in [wrong_key, signed_clear_flags, garbage] {
        assert_eq!(
            world.client().try_check(&world.asset, &report, &signature),
            Err(Ok(GuardError::InvalidSignature))
        );
    }
}

#[test]
fn rotation_retires_the_old_key() {
    let world = World::new();
    let next = key(9);
    let next_public = public(&world.env, &next);
    world.env.mock_all_auths();
    world.client().set_attester(&next_public);

    let report = world.report(0);
    assert_eq!(
        check(&world, &world.asset, &report),
        Err(GuardError::InvalidSignature)
    );
    world
        .client()
        .check(&world.asset, &report, &world.sign(&next, &report));
    assert_eq!(world.client().policy().attester, next_public);
}

#[test]
fn only_the_admin_can_rotate() {
    let world = World::new();
    let stranger = Address::generate(&world.env);
    let next = public(&world.env, &key(9));
    let result = world
        .client()
        .mock_auths(&[MockAuth {
            address: &stranger,
            invoke: &MockAuthInvoke {
                contract: &world.guard,
                fn_name: "set_attester",
                args: (next.clone(),).into_val(&world.env),
                sub_invokes: &[],
            },
        }])
        .try_set_attester(&next);
    assert!(result.is_err());
    assert_eq!(
        world.client().policy().attester,
        public(&world.env, &world.key)
    );
}

#[test]
fn policy_reports_the_configuration() {
    let world = World::new();
    let policy = world.client().policy();
    assert_eq!(policy.admin, world.admin);
    assert_eq!(policy.code, String::from_str(&world.env, "USDC"));
    assert_eq!(policy.issuer, world.issuer);
    assert_eq!(policy.asset, world.asset);
    assert_eq!(policy.allowed_flags, AUTH_REVOCABLE | AUTH_CLAWBACK_ENABLED);
    assert_eq!(policy.max_age, MAX_AGE);
    assert_eq!(policy.verifier, world.verifier);
}

#[test]
fn constructor_rejects_bad_configuration() {
    let world = World::new();
    let env = &world.env;
    let good_key = public(env, &world.key);
    let zero_key = BytesN::from_array(env, &[0; 32]);
    let contract_issuer = Address::generate(env);
    let cases = [
        ("", &world.issuer, 0, &good_key, MAX_AGE),
        ("US-C", &world.issuer, 0, &good_key, MAX_AGE),
        ("ABCDEFGHIJKLM", &world.issuer, 0, &good_key, MAX_AGE),
        ("USDC", &contract_issuer, 0, &good_key, MAX_AGE),
        ("USDC", &world.issuer, 8, &good_key, MAX_AGE),
        ("USDC", &world.issuer, 0, &zero_key, MAX_AGE),
        ("USDC", &world.issuer, 0, &good_key, 0),
        ("USDC", &world.issuer, 0, &good_key, 17_281),
    ];
    for (code, issuer, allowed, attester, max_age) in cases {
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            env.register(
                AssetGuard,
                (
                    world.admin.clone(),
                    String::from_str(env, code),
                    issuer.clone(),
                    allowed,
                    attester.clone(),
                    max_age,
                    world.verifier.clone(),
                ),
            )
        }));
        assert!(result.is_err(), "accepted {code:?} {allowed} {max_age}");
    }
}
