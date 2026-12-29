#![cfg(test)]
//! Unit tests for the shielded vault's contract logic (Merkle append/roots, nullifier replay,
//! canonicality gating, pinned NAV / staleness, proof gating, change notes). The ZK verifier, the basket
//! NAV and the USDC token are mocked so these tests exercise the contract, not the cryptography (covered
//! by the on-chain smokes + circuit tests). Run with `cargo test`.

use crate::{Config, NavView, ShieldedVault, ShieldedVaultClient, Tree};
use soroban_sdk::{
    contract, contractimpl, testutils::Address as _, token, Address, Bytes, BytesN, Env, Vec,
};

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

// Simulates a basket whose nav() reverts because the oracle rejected a stale price (StalePrice).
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

fn setup_with(reject: bool, stale_basket: bool) -> Fixture {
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
    let basket = if stale_basket {
        e.register(MockBasketStale, ())
    } else {
        e.register(MockBasket, ())
    };
    let cfg = Config {
        usdc: usdc.clone(),
        verifier,
        oracle: Address::generate(&e),
        fee_bps: 0,
        basket,
        denoms: Vec::from_array(&e, [100_000i128, 400_000, 1_000_000]),
    };
    let vault = ShieldedVaultClient::new(&e, &e.register(ShieldedVault, (cfg,)));
    let user = Address::generate(&e);
    token::StellarAssetClient::new(&e, &usdc).mint(&user, &1_000_000_000);
    Fixture { e, vault, usdc, user }
}

fn setup(reject: bool) -> Fixture {
    setup_with(reject, false)
}

// canonical 248-bit value (top byte zero) carrying `tag` in the low byte
fn bn(e: &Env, tag: u8) -> BytesN<32> {
    let mut a = [0u8; 32];
    a[31] = tag;
    BytesN::from_array(e, &a)
}

#[test]
fn deposit_appends_and_advances_root() {
    let f = setup(false);
    let empty = f.vault.root(&Tree::Usdc);
    f.vault.deposit(&f.user, &1_000_000, &bn(&f.e, 1), &Bytes::new(&f.e));
    assert_eq!(f.vault.next_index(&Tree::Usdc), 1);
    assert_ne!(f.vault.root(&Tree::Usdc), empty);
    let bal = token::TokenClient::new(&f.e, &f.usdc).balance(&f.vault.address);
    assert_eq!(bal, 1_000_000);
}

#[test]
fn buy_spends_note_and_mints_share() {
    let f = setup(false);
    f.vault.deposit(&f.user, &1_000_000, &bn(&f.e, 1), &Bytes::new(&f.e));
    let root = f.vault.root(&Tree::Usdc);
    f.vault.buy(&Bytes::new(&f.e), &root, &bn(&f.e, 2), &bn(&f.e, 3), &0);
    assert_eq!(f.vault.next_index(&Tree::Share), 1);
}

#[test]
fn nullifier_replay_is_blocked() {
    let f = setup(false);
    f.vault.deposit(&f.user, &1_000_000, &bn(&f.e, 1), &Bytes::new(&f.e));
    let root = f.vault.root(&Tree::Usdc);
    let nul = bn(&f.e, 2);
    f.vault.buy(&Bytes::new(&f.e), &root, &nul, &bn(&f.e, 3), &0);
    let r = f.vault.try_buy(&Bytes::new(&f.e), &root, &nul, &bn(&f.e, 4), &0);
    assert_eq!(r, Err(Ok(crate::Error::NullifierUsed)));
}

#[test]
fn unknown_root_is_rejected() {
    let f = setup(false);
    f.vault.deposit(&f.user, &1_000_000, &bn(&f.e, 1), &Bytes::new(&f.e));
    let r = f.vault.try_buy(&Bytes::new(&f.e), &bn(&f.e, 9), &bn(&f.e, 2), &bn(&f.e, 3), &0);
    assert_eq!(r, Err(Ok(crate::Error::UnknownRoot)));
}

#[test]
fn non_canonical_input_is_rejected() {
    // a nullifier with a nonzero top byte is not in canonical 248-bit form -> rejected (anti proof-replay)
    let f = setup(false);
    f.vault.deposit(&f.user, &1_000_000, &bn(&f.e, 1), &Bytes::new(&f.e));
    let root = f.vault.root(&Tree::Usdc);
    let mut noncanon = [0u8; 32];
    noncanon[0] = 1; // top byte set
    let bad = BytesN::from_array(&f.e, &noncanon);
    let r = f.vault.try_buy(&Bytes::new(&f.e), &root, &bad, &bn(&f.e, 3), &0);
    assert_eq!(r, Err(Ok(crate::Error::NonCanonical)));
}

#[test]
fn wrong_fee_is_rejected() {
    let f = setup(false);
    f.vault.deposit(&f.user, &1_000_000, &bn(&f.e, 1), &Bytes::new(&f.e));
    let root = f.vault.root(&Tree::Usdc);
    let r = f.vault.try_buy(&Bytes::new(&f.e), &root, &bn(&f.e, 2), &bn(&f.e, 3), &30);
    assert_eq!(r, Err(Ok(crate::Error::WrongFee)));
}

#[test]
fn bad_proof_is_rejected() {
    let f = setup(true); // rejecting verifier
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
    assert_eq!(before - after, 400_000);
    assert_eq!(f.vault.next_index(&Tree::Usdc), 2);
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
    let f = setup_with(false, true);
    f.vault.deposit(&f.user, &1_000_000, &bn(&f.e, 1), &Bytes::new(&f.e));
    let root = f.vault.root(&Tree::Usdc);
    let r = f.vault.try_buy(&Bytes::new(&f.e), &root, &bn(&f.e, 2), &bn(&f.e, 3), &0);
    assert!(r.is_err());
}

#[test]
#[should_panic]
fn constructor_rejects_fee_over_cap() {
    let e = Env::default();
    e.mock_all_auths();
    let admin = Address::generate(&e);
    let usdc = e.register_stellar_asset_contract_v2(admin.clone()).address();
    let cfg = Config {
        usdc, verifier: Address::generate(&e), oracle: Address::generate(&e),
        fee_bps: 10001, basket: Address::generate(&e), denoms: Vec::new(&e),
    };
    let _ = e.register(ShieldedVault, (cfg,)); // must panic (fee over cap)
}

#[test]
fn deposit_non_denomination_is_rejected() {
    // 999 is not one of the configured denominations -> BadDenom (public amounts must be uniform)
    let f = setup(false);
    let r = f.vault.try_deposit(&f.user, &999, &bn(&f.e, 1), &Bytes::new(&f.e));
    assert_eq!(r, Err(Ok(crate::Error::BadDenom)));
}

#[test]
fn withdraw_non_denomination_is_rejected() {
    // amount_out 123_456 is not a configured denomination -> BadDenom, rejected before the proof check
    let f = setup(false);
    f.vault.deposit(&f.user, &1_000_000, &bn(&f.e, 1), &Bytes::new(&f.e));
    let root = f.vault.root(&Tree::Usdc);
    let r = f.vault.try_withdraw(&Bytes::new(&f.e), &root, &bn(&f.e, 2), &123_456, &f.user, &bn(&f.e, 7));
    assert_eq!(r, Err(Ok(crate::Error::BadDenom)));
}

#[test]
fn empty_denomination_set_allows_any_amount() {
    // a vault configured with NO denominations (feature off) accepts an arbitrary (non-round) amount
    let e = Env::default();
    e.mock_all_auths();
    let admin = Address::generate(&e);
    let sac = e.register_stellar_asset_contract_v2(admin.clone());
    let usdc = sac.address();
    let verifier = e.register(MockVerifierOk, ());
    let basket = e.register(MockBasket, ());
    let cfg = Config {
        usdc: usdc.clone(), verifier, oracle: Address::generate(&e),
        fee_bps: 0, basket, denoms: Vec::new(&e),
    };
    let vault = ShieldedVaultClient::new(&e, &e.register(ShieldedVault, (cfg,)));
    let user = Address::generate(&e);
    token::StellarAssetClient::new(&e, &usdc).mint(&user, &1_000_000_000);
    vault.deposit(&user, &333_333, &bn(&e, 1), &Bytes::new(&e));
    assert_eq!(vault.next_index(&Tree::Usdc), 1);
}

#[test]
#[should_panic]
fn constructor_rejects_nonpositive_denomination() {
    let e = Env::default();
    e.mock_all_auths();
    let admin = Address::generate(&e);
    let usdc = e.register_stellar_asset_contract_v2(admin.clone()).address();
    let cfg = Config {
        usdc, verifier: Address::generate(&e), oracle: Address::generate(&e),
        fee_bps: 0, basket: Address::generate(&e), denoms: Vec::from_array(&e, [0i128]),
    };
    let _ = e.register(ShieldedVault, (cfg,)); // must panic (denomination <= 0)
}
