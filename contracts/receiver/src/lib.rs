//! A minimal integration: take deposits of one asset, asking Asset Guard first.
//!
//! Withdrawals never ask the guard, so a silent attester or a changed issuer
//! flag cannot trap funds that were already accepted.
#![no_std]

use asset_guard_interface::{GuardClient, RiskReport};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error,
    symbol_short, token::TokenClient, Address, BytesN, Env, Symbol,
};

const DAY: u32 = 17_280; // ledgers, at about 5 s each
const GUARD: Symbol = symbol_short!("GUARD");
const ASSET: Symbol = symbol_short!("ASSET");

/// Numbered from 100 so they cannot be mistaken for the guard's error codes.
#[contracterror]
#[repr(u32)]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum ReceiverError {
    InvalidAmount = 100,
    InsufficientBalance = 101,
}

#[contracttype]
enum DataKey {
    Balance(Address),
}

#[contractevent]
pub struct Deposit {
    #[topic]
    pub from: Address,
    pub amount: i128,
}

#[contractevent]
pub struct Withdrawal {
    #[topic]
    pub from: Address,
    pub amount: i128,
}

#[contract]
pub struct Receiver;

#[contractimpl]
impl Receiver {
    pub fn __constructor(env: Env, guard: Address) {
        let asset = GuardClient::new(&env, &guard).policy().asset;
        env.storage().instance().set(&GUARD, &guard);
        env.storage().instance().set(&ASSET, &asset);
        env.storage().instance().extend_ttl(100 * DAY, 120 * DAY);
    }

    /// Takes `amount` of `offered` from `from`, only if the guard accepts it.
    /// Any guard error aborts the call, so nothing moves.
    pub fn deposit(
        env: Env,
        from: Address,
        offered: Address,
        amount: i128,
        report: RiskReport,
        signature: BytesN<64>,
    ) {
        if amount <= 0 {
            panic_with_error!(&env, ReceiverError::InvalidAmount);
        }
        from.require_auth();
        GuardClient::new(&env, &Self::guard(env.clone())).check(&offered, &report, &signature);
        TokenClient::new(&env, &offered).transfer(&from, env.current_contract_address(), &amount);
        set_balance(
            &env,
            &from,
            Self::balance(env.clone(), from.clone()) + amount,
        );
        Deposit { from, amount }.publish(&env);
    }

    /// Returns a depositor's own tokens.
    pub fn withdraw(env: Env, from: Address, amount: i128) {
        if amount <= 0 {
            panic_with_error!(&env, ReceiverError::InvalidAmount);
        }
        from.require_auth();
        let balance = Self::balance(env.clone(), from.clone());
        if amount > balance {
            panic_with_error!(&env, ReceiverError::InsufficientBalance);
        }
        set_balance(&env, &from, balance - amount);
        let asset: Address = env.storage().instance().get(&ASSET).unwrap();
        TokenClient::new(&env, &asset).transfer(&env.current_contract_address(), &from, &amount);
        Withdrawal { from, amount }.publish(&env);
    }

    pub fn balance(env: Env, from: Address) -> i128 {
        env.storage()
            .persistent()
            .get(&DataKey::Balance(from))
            .unwrap_or(0)
    }

    pub fn guard(env: Env) -> Address {
        env.storage().instance().get(&GUARD).unwrap()
    }
}

fn set_balance(env: &Env, from: &Address, amount: i128) {
    let key = DataKey::Balance(from.clone());
    env.storage().persistent().set(&key, &amount);
    env.storage()
        .persistent()
        .extend_ttl(&key, 100 * DAY, 120 * DAY);
    env.storage().instance().extend_ttl(100 * DAY, 120 * DAY);
}
