#![cfg(test)]
//! Unit tests for the shielded vault's contract logic (Merkle append/roots, nullifier replay, NAV band,
//! proof gating, change notes). The ZK verifier, the basket NAV and the USDC token are mocked so these
//! tests exercise the contract, not the cryptography (that is covered by the on-chain smokes + circuit
//! tests). Run with `cargo test`.

use crate::{Config, NavView, ShieldedVault, ShieldedVaultClient, Tree};
use soroban_sdk::{
    contract, contractimpl, testutils::Address as _, token, Address, Bytes, BytesN, Env, Vec,
};

// --- mocks ---
#[contract]
pub struct MockVerifierOk;
#[contractimpl]
impl MockVerifierOk {
    pub fn verify_proof(_e: Env, _circuit_type: u32, _public_inputs: Bytes, _proof: Bytes) -> bool {
        true
    }
}

#[contract]
pub struct MockVerifierReject;
#[contractimpl]
impl MockVerifierReject {
    pub fn verify_proof(_e: Env, _circuit_type: u32, _public_inputs: Bytes, _proof: Bytes) -> bool {
        false
    }
}

#[contract]
pub struct MockBasket;
#[contractimpl]
impl MockBasket {
    pub fn nav(e: Env) -> NavView {
        NavView {
            nav_per_share: 10_000_000, // $1.00 at 7-dec
            tvl: 0,
            supply: 0,
            prices: Vec::new(&e),
            holdings: Vec::new(&e),
            weights_bps: Vec::new(&e),
        }
    }
}

// Simulates a basket whose nav() reverts because the oracle rejected a stale price (Error #3 StalePrice).
#[contract]
pub struct MockBasketStale;
#[contractimpl]
impl MockBasketStale {
    pub fn nav(_e: Env) -> NavView {
        panic!("stale price")
    }
}

struct Fixture {
    e: Env,
    vault: ShieldedVaultClient<'static>,
    usdc: Address,
    user: Address,
}

fn setup(reject: bool) -> Fixture {
    let e = Env::default();
    e.mock_all_auths();
    let admin = Address::generate(&e);
    let sac = e.register_stellar_asset_contract_v2(admin.clone());
    let usdc = sac.address();
    let verifier = if reject {
        e.register(MockVerifierReject, ())
    } else {
        e.register(MockVerifierOk, ())
    };
    let basket = e.register(MockBasket, ());
    let cfg = Config {
        usdc: usdc.clone(),
        verifier,
        oracle: Address::generate(&e),
        fee_bps: 0,
        basket,
        nav_band_bps: 500,
    };
    let vault = ShieldedVaultClient::new(&e, &e.register(ShieldedVault, (cfg,)));
    let user = Address::generate(&e);
    token::StellarAssetClient::new(&e, &usdc).mint(&user, &1_000_000_000);
    Fixture { e, vault, usdc, user }
}

fn bn(e: &Env, tag: u8) -> BytesN<32> {
    BytesN::from_array(e, &[tag; 32])
}

#[test]
fn deposit_appends_and_advances_root() {
    let f = setup(false);
    let empty = f.vault.root(&Tree::Usdc);
    f.vault.deposit(&f.user, &1_000_000, &bn(&f.e, 1), &Bytes::new(&f.e));
    assert_eq!(f.vault.next_index(&Tree::Usdc), 1);
    assert_ne!(f.vault.root(&Tree::Usdc), empty);
    // the depositor's USDC actually moved into the vault
    let bal = token::TokenClient::new(&f.e, &f.usdc).balance(&f.vault.address);
    assert_eq!(bal, 1_000_000);
}

#[test]
fn buy_spends_note_and_mints_share() {
    let f = setup(false);
    f.vault.deposit(&f.user, &1_000_000, &bn(&f.e, 1), &Bytes::new(&f.e));
    let root = f.vault.root(&Tree::Usdc);
    f.vault.buy(&Bytes::new(&f.e), &root, &bn(&f.e, 2), &bn(&f.e, 3), &10_000_000, &0);
    assert_eq!(f.vault.next_index(&Tree::Share), 1); // share note appended
}

#[test]
fn nullifier_replay_is_blocked() {
    let f = setup(false);
    f.vault.deposit(&f.user, &1_000_000, &bn(&f.e, 1), &Bytes::new(&f.e));
    let root = f.vault.root(&Tree::Usdc);
    let nul = bn(&f.e, 2);
    f.vault.buy(&Bytes::new(&f.e), &root, &nul, &bn(&f.e, 3), &10_000_000, &0);
    let r = f.vault.try_buy(&Bytes::new(&f.e), &root, &nul, &bn(&f.e, 4), &10_000_000, &0);
    assert_eq!(r, Err(Ok(crate::Error::NullifierUsed)));
}

#[test]
fn unknown_root_is_rejected() {
    let f = setup(false);
    f.vault.deposit(&f.user, &1_000_000, &bn(&f.e, 1), &Bytes::new(&f.e));
    let r = f.vault.try_buy(&Bytes::new(&f.e), &bn(&f.e, 9), &bn(&f.e, 2), &bn(&f.e, 3), &10_000_000, &0);
    assert_eq!(r, Err(Ok(crate::Error::UnknownRoot)));
}

#[test]
fn off_band_nav_is_rejected() {
    let f = setup(false);
    f.vault.deposit(&f.user, &1_000_000, &bn(&f.e, 1), &Bytes::new(&f.e));
    let root = f.vault.root(&Tree::Usdc);
    // basket NAV is 1e7; band is 5% -> [9_500_000, 10_500_000]; 2e7 is far outside
    let r = f.vault.try_buy(&Bytes::new(&f.e), &root, &bn(&f.e, 2), &bn(&f.e, 3), &20_000_000, &0);
    assert_eq!(r, Err(Ok(crate::Error::OffNav)));
}

#[test]
fn wrong_fee_is_rejected() {
    let f = setup(false);
    f.vault.deposit(&f.user, &1_000_000, &bn(&f.e, 1), &Bytes::new(&f.e));
    let root = f.vault.root(&Tree::Usdc);
    let r = f.vault.try_buy(&Bytes::new(&f.e), &root, &bn(&f.e, 2), &bn(&f.e, 3), &10_000_000, &30);
    assert_eq!(r, Err(Ok(crate::Error::WrongFee)));
}

#[test]
fn bad_proof_is_rejected() {
    let f = setup(true); // rejecting verifier
    // deposit also verifies a proof -> should fail with BadProof
    let r = f.vault.try_deposit(&f.user, &1_000_000, &bn(&f.e, 1), &Bytes::new(&f.e));
    assert_eq!(r, Err(Ok(crate::Error::BadProof)));
}

#[test]
fn withdraw_releases_and_appends_change() {
    let f = setup(false);
    f.vault.deposit(&f.user, &1_000_000, &bn(&f.e, 1), &Bytes::new(&f.e));
    let root = f.vault.root(&Tree::Usdc);
    let before = token::TokenClient::new(&f.e, &f.usdc).balance(&f.vault.address);
    f.vault.withdraw(&Bytes::new(&f.e), &root, &bn(&f.e, 2), &400_000, &f.user, &bn(&f.e, 7));
    let after = token::TokenClient::new(&f.e, &f.usdc).balance(&f.vault.address);
    assert_eq!(before - after, 400_000); // released
    assert_eq!(f.vault.next_index(&Tree::Usdc), 2); // original note + change note
}

#[test]
fn zero_amount_deposit_is_rejected() {
    let f = setup(false);
    let r = f.vault.try_deposit(&f.user, &0, &bn(&f.e, 1), &Bytes::new(&f.e));
    assert_eq!(r, Err(Ok(crate::Error::ZeroAmount)));
}

#[test]
fn stale_nav_reverts_buy() {
    // basket.nav() panics (as it would when the oracle rejects a stale price) -> buy must not succeed
    let e = Env::default();
    e.mock_all_auths();
    let admin = Address::generate(&e);
    let sac = e.register_stellar_asset_contract_v2(admin.clone());
    let usdc = sac.address();
    let verifier = e.register(MockVerifierOk, ());
    let basket = e.register(MockBasketStale, ());
    let cfg = Config {
        usdc: usdc.clone(), verifier, oracle: Address::generate(&e), fee_bps: 0, basket, nav_band_bps: 500,
    };
    let vault = ShieldedVaultClient::new(&e, &e.register(ShieldedVault, (cfg,)));
    let user = Address::generate(&e);
    token::StellarAssetClient::new(&e, &usdc).mint(&user, &1_000_000_000);
    vault.deposit(&user, &1_000_000, &bn(&e, 1), &Bytes::new(&e));
    let root = vault.root(&Tree::Usdc);
    let r = vault.try_buy(&Bytes::new(&e), &root, &bn(&e, 2), &bn(&e, 3), &10_000_000, &0);
    assert!(r.is_err()); // the stale-NAV revert propagates; buy is blocked
}
