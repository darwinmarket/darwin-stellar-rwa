#![no_std]
//! TEST FIXTURE ONLY: a basket that returns a constant per-share NAV, so on-chain e2e tests of the
//! shielded vault's pinned-NAV path are deterministic (the real DXBC basket's NAV drifts with the oracle
//! during the minutes depth-20 proving takes). The real-basket NAV integration + staleness are validated
//! separately (on-chain NAV-band smoke against DXBC + the vault's `stale_nav_reverts_buy` unit test).
use soroban_sdk::{contract, contractimpl, contracttype, Env, Vec};

#[contracttype]
#[derive(Clone)]
pub struct NavView {
    pub nav_per_share: i128,
    pub tvl: i128,
    pub supply: i128,
    pub prices: Vec<i128>,
    pub holdings: Vec<i128>,
    pub weights_bps: Vec<u32>,
}

#[contract]
pub struct FixedBasket;

#[contractimpl]
impl FixedBasket {
    pub fn __constructor(e: Env, nav_per_share: i128) {
        e.storage().instance().set(&symbol(), &nav_per_share);
    }
    pub fn nav(e: Env) -> NavView {
        let n: i128 = e.storage().instance().get(&symbol()).unwrap();
        NavView { nav_per_share: n, tvl: 0, supply: 0, prices: Vec::new(&e), holdings: Vec::new(&e), weights_bps: Vec::new(&e) }
    }
}
fn symbol() -> soroban_sdk::Symbol {
    soroban_sdk::symbol_short!("NAV")
}
