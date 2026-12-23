mod common;

use asset_guard::GuardError;
use asset_guard_interface::{AUTH_REQUIRED, AUTH_REVOCABLE};
use asset_guard_receiver::{Receiver, ReceiverClient, ReceiverError};
use common::{World, MAX_AGE};
use soroban_sdk::{
    testutils::{Address as _, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    Address,
};

struct Setup {
    world: World,
    receiver: Address,
    user: Address,
}

impl Setup {
    fn new() -> Self {
        let world = World::new();
        let env = &world.env;
        env.mock_all_auths();
        let receiver = env.register(Receiver, (world.guard.clone(),));
        let user = Address::generate(env);
        for asset in [&world.asset, &world.lookalike] {
            StellarAssetClient::new(env, asset).mint(&user, &100);
        }
        Self {
            world,
            receiver,
            user,
        }
    }

    fn client(&self) -> ReceiverClient<'_> {
        ReceiverClient::new(&self.world.env, &self.receiver)
    }

    /// (held by the user, held by the receiver)
    fn balances(&self, asset: &Address) -> (i128, i128) {
        let token = TokenClient::new(&self.world.env, asset);
        (token.balance(&self.user), token.balance(&self.receiver))
    }

    fn deposit(&self, asset: &Address, amount: i128, flags: u32) -> Option<u32> {
        let report = self.world.report(flags);
        let signature = self.world.sign(&self.world.key, &report);
        match self
            .client()
            .try_deposit(&self.user, asset, &amount, &report, &signature)
        {
            Ok(_) => None,
            Err(Ok(error)) => Some(error.get_code()),
            Err(Err(host)) => panic!("host error {host:?}"),
        }
    }
}

#[test]
fn deposit_and_withdraw_move_real_sac_balances() {
    let setup = Setup::new();
    let asset = &setup.world.asset;
    assert_eq!(setup.deposit(asset, 40, AUTH_REVOCABLE), None);
    assert_eq!(setup.balances(asset), (60, 40));
    assert_eq!(setup.client().balance(&setup.user), 40);

    setup.client().withdraw(&setup.user, &15);
    assert_eq!(setup.balances(asset), (75, 25));
    assert_eq!(setup.client().balance(&setup.user), 25);
}

#[test]
fn refused_deposits_move_nothing() {
    let setup = Setup::new();
    let world = &setup.world;
    assert_eq!(
        setup.deposit(&world.lookalike, 10, 0),
        Some(GuardError::WrongIssuer as u32)
    );
    assert_eq!(
        setup.deposit(&world.asset, 10, AUTH_REQUIRED),
        Some(GuardError::RiskyAsset as u32)
    );
    assert_eq!(setup.balances(&world.lookalike), (100, 0));
    assert_eq!(setup.balances(&world.asset), (100, 0));
    assert_eq!(setup.client().balance(&setup.user), 0);
}

#[test]
fn withdrawal_needs_no_attestation() {
    let setup = Setup::new();
    assert_eq!(setup.deposit(&setup.world.asset, 10, 0), None);
    // Long after every report has expired.
    let env = &setup.world.env;
    env.ledger()
        .set_sequence_number(env.ledger().sequence() + 100 * MAX_AGE);
    setup.client().withdraw(&setup.user, &10);
    assert_eq!(setup.balances(&setup.world.asset), (100, 0));
}

#[test]
fn amounts_are_checked() {
    let setup = Setup::new();
    assert_eq!(
        setup.deposit(&setup.world.asset, 0, 0),
        Some(ReceiverError::InvalidAmount as u32)
    );
    assert_eq!(
        setup.client().try_withdraw(&setup.user, &1),
        Err(Ok(ReceiverError::InsufficientBalance.into()))
    );
}
