#![no_std]
//! Darwin Shielded Vault (prototype).
//!
//! Confidential deposit -> NAV-priced private shares -> private redeem, via zero-knowledge proofs
//! (UltraHonk) over note commitments. Observers see only commitments, nullifiers and roots.
//!
//! The ZK verification is REAL for every state-changing call: `deposit` proves the note value == the
//! PUBLIC amount locked (no mint-from-nothing), and `buy`/`sell`/`withdraw` prove membership + a
//! range-checked value identity. All call a deployed UltraHonk verifier; proofs are keccak-oracle.
//!
//! The Merkle trees are maintained ON-CHAIN (no trusted root-ring): `deposit`/`buy`/`sell` append their
//! output commitment to an incremental Merkle tree the contract owns, computing the new root with the
//! SAME hash the circuits use -- keccak256 truncated to 248 bits -- so a submitted root is provably the
//! contract's own. Two trees: USDC notes (deposits + sell outputs) and SHARE notes (buy outputs). A ring
//! of recent roots is kept so a proof made against a slightly older root still validates.
//!
//! NAV is PINNED on-chain: `buy`/`sell` read the live per-share basket NAV (`basket.nav()`, which reverts
//! on a stale oracle price) and feed it as the proof's `nav` public input, so a spender cannot pick a
//! favorable price. Value conservation is a floor (rounding dust stays in the pool). All field-valued
//! inputs must be in canonical 248-bit form (unique encoding -> no proof-replay multi-spend). The
//! Address<->Field binding for `withdraw` derives the recipient on-chain from `to`. Nullifiers are
//! domain-tagged per tree and their storage TTL is bumped so a spent note can never resurface. The only
//! cleartext on-chain amounts -- `deposit.amount` and `withdraw.amount_out` -- are restricted to a
//! configured denomination set, so public values are uniform and cannot re-link deposits to withdrawals.
//! Testnet R&D.

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype, panic_with_error,
    token::TokenClient, xdr::ToXdr, Address, Bytes, BytesN, Env, Vec,
};

#[cfg(test)]
mod test;

const DEPTH: u32 = 20; // Merkle depth (~1M leaves per tree)
const ROOT_RING: u32 = 32; // recent roots kept acceptable per tree
const STATE_TTL: u32 = 3_110_400; // ~6 months at 5s/ledger; bumped on every state change (a keeper re-bumps)
const CT_DEPOSIT: u32 = 0;
const CT_WITHDRAW: u32 = 1;
const CT_BUY: u32 = 2;
const CT_SELL: u32 = 3;

#[contractclient(name = "VerifierClient")]
pub trait VerifierInterface {
    fn verify_proof(circuit_type: u32, public_inputs: Bytes, proof: Bytes) -> bool;
}

// Darwin basket NAV view (read the real per-share backing from on-chain state).
#[contracttype]
#[derive(Clone)]
pub struct NavView {
    pub nav_per_share: i128, // USDC base units per whole share (7-dec)
    pub tvl: i128,
    pub supply: i128,
    pub prices: Vec<i128>,
    pub holdings: Vec<i128>,
    pub weights_bps: Vec<u32>,
}

#[contractclient(name = "BasketClient")]
pub trait BasketInterface {
    fn nav() -> NavView;
}

#[contracterror]
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum Error {
    ZeroAmount = 1,
    UnknownRoot = 2,
    NullifierUsed = 3,
    BadProof = 4,
    OffNav = 5,
    WrongFee = 6,
    TreeFull = 7,
    NonCanonical = 8, // a field-valued BytesN<32> input was not in canonical 248-bit form
    BadDenom = 9,     // a PUBLIC boundary amount was not one of the configured denominations
}

#[contracttype]
#[derive(Clone, Copy)]
pub enum Tree {
    Usdc,
    Share,
}

#[contracttype]
pub enum DataKey {
    Config,
    Filled(Tree),    // Vec<BytesN<32>> length DEPTH: cached left-subtree roots
    NextIndex(Tree), // u32: next free leaf index
    Roots(Tree),     // Vec<BytesN<32>>: recent roots ring
    Nullifier(BytesN<32>),
}

#[contracttype]
#[derive(Clone)]
pub struct Config {
    pub usdc: Address,
    pub verifier: Address,
    pub oracle: Address,   // (informational) the oracle the basket prices against
    pub fee_bps: u32,
    pub basket: Address,   // Darwin basket contract; its nav() gives the real per-share NAV (pinned on-chain)
    pub denoms: Vec<i128>, // allowed PUBLIC deposit/withdraw amounts; empty = feature off (any amount)
}

#[contractevent]
pub struct Deposited {
    pub commitment: BytesN<32>,
    pub amount: i128,
}
#[contractevent]
pub struct Bought {
    pub nullifier: BytesN<32>,
    pub share_commitment: BytesN<32>,
}
#[contractevent]
pub struct Sold {
    pub nullifier: BytesN<32>,
    pub usdc_commitment: BytesN<32>,
}
#[contractevent]
pub struct Withdrawn {
    pub nullifier: BytesN<32>,
    pub to: Address,
    pub amount: i128,
    pub change_commitment: BytesN<32>, // the appended USDC change leaf (so observers can rebuild the tree)
}

#[contract]
pub struct ShieldedVault;

#[contractimpl]
impl ShieldedVault {
    pub fn __constructor(e: Env, cfg: Config) {
        // reject a misconfigured fee at deploy time (fee_bps > 10000 would make every buy/sell revert)
        if cfg.fee_bps > 10000 {
            panic_with_error!(&e, Error::WrongFee);
        }
        // a configured denomination must be strictly positive (a zero/negative denom would be a footgun)
        for d in cfg.denoms.iter() {
            if d <= 0 {
                panic_with_error!(&e, Error::ZeroAmount);
            }
        }
        e.storage().instance().set(&DataKey::Config, &cfg);
        Self::tree_init(&e, Tree::Usdc);
        Self::tree_init(&e, Tree::Share);
    }

    /// Lock a PUBLIC usdc amount into a fresh USDC note `commitment`. A ZK proof binds the note's hidden
    /// value to the PUBLIC `amount` (public inputs [amount, commitment]), so a depositor cannot commit to
    /// a note worth more than they lock -- closing the mint-from-nothing hole. The contract then appends
    /// the commitment to the USDC tree and the new root becomes spendable.
    pub fn deposit(e: Env, from: Address, amount: i128, commitment: BytesN<32>, proof: Bytes) -> Result<(), Error> {
        from.require_auth();
        if amount <= 0 {
            return Err(Error::ZeroAmount);
        }
        if !Self::canon(&commitment) {
            return Err(Error::NonCanonical);
        }
        let cfg = Self::cfg(&e);
        if !Self::denom_ok(&cfg, amount) {
            return Err(Error::BadDenom);
        }
        let mut pi = Bytes::new(&e);
        Self::put_u(&e, &mut pi, amount as u128);
        Self::put_bn(&e, &mut pi, &commitment);
        if !VerifierClient::new(&e, &cfg.verifier).verify_proof(&CT_DEPOSIT, &pi, &proof) {
            return Err(Error::BadProof);
        }
        TokenClient::new(&e, &cfg.usdc).transfer(&from, &e.current_contract_address(), &amount);
        Self::append(&e, Tree::Usdc, &commitment)?;
        Deposited { commitment, amount }.publish(&e);
        Ok(())
    }

    /// Spend a USDC note -> mint a share note. `nav` is NOT caller-supplied: the contract pins it to the
    /// live basket NAV (`basket.nav()`), so the spender cannot pick a favorable price within a band.
    /// Public inputs: [root, nullifier, share_commitment, nav, fee_bps].
    pub fn buy(
        e: Env, proof: Bytes, root: BytesN<32>, nullifier: BytesN<32>, share_commitment: BytesN<32>,
        fee_bps: u32,
    ) -> Result<(), Error> {
        let cfg = Self::cfg(&e);
        if fee_bps != cfg.fee_bps {
            return Err(Error::WrongFee);
        }
        if !(Self::canon(&root) && Self::canon(&nullifier) && Self::canon(&share_commitment)) {
            return Err(Error::NonCanonical);
        }
        Self::guard(&e, Tree::Usdc, &root, &nullifier)?;
        let nav = Self::read_nav(&e, &cfg)?;
        let mut pi = Bytes::new(&e);
        Self::put_bn(&e, &mut pi, &root);
        Self::put_bn(&e, &mut pi, &nullifier);
        Self::put_bn(&e, &mut pi, &share_commitment);
        Self::put_u(&e, &mut pi, nav as u128);
        Self::put_u(&e, &mut pi, fee_bps as u128);
        if !VerifierClient::new(&e, &cfg.verifier).verify_proof(&CT_BUY, &pi, &proof) {
            return Err(Error::BadProof);
        }
        Self::spend(&e, &nullifier);
        Self::append(&e, Tree::Share, &share_commitment)?;
        Bought { nullifier, share_commitment }.publish(&e);
        Ok(())
    }

    /// Spend a share note -> mint a USDC note. `nav` is pinned on-chain to the live basket NAV (not
    /// caller-supplied). Public inputs: [root, nullifier, usdc_commitment, nav, fee_bps].
    pub fn sell(
        e: Env, proof: Bytes, root: BytesN<32>, nullifier: BytesN<32>, usdc_commitment: BytesN<32>,
        fee_bps: u32,
    ) -> Result<(), Error> {
        let cfg = Self::cfg(&e);
        if fee_bps != cfg.fee_bps {
            return Err(Error::WrongFee);
        }
        if !(Self::canon(&root) && Self::canon(&nullifier) && Self::canon(&usdc_commitment)) {
            return Err(Error::NonCanonical);
        }
        Self::guard(&e, Tree::Share, &root, &nullifier)?;
        let nav = Self::read_nav(&e, &cfg)?;
        let mut pi = Bytes::new(&e);
        Self::put_bn(&e, &mut pi, &root);
        Self::put_bn(&e, &mut pi, &nullifier);
        Self::put_bn(&e, &mut pi, &usdc_commitment);
        Self::put_u(&e, &mut pi, nav as u128);
        Self::put_u(&e, &mut pi, fee_bps as u128);
        if !VerifierClient::new(&e, &cfg.verifier).verify_proof(&CT_SELL, &pi, &proof) {
            return Err(Error::BadProof);
        }
        Self::spend(&e, &nullifier);
        Self::append(&e, Tree::Usdc, &usdc_commitment)?;
        Sold { nullifier, usdc_commitment }.publish(&e);
        Ok(())
    }

    /// Spend a USDC note -> release PUBLIC usdc to `to`. Public inputs: [root, nullifier, amount_out,
    /// recipient]; the recipient public input is the contract's canonical encoding of `to`, so a proof
    /// made for one recipient cannot be redirected.
    pub fn withdraw(
        e: Env, proof: Bytes, root: BytesN<32>, nullifier: BytesN<32>, amount_out: i128, to: Address,
        change_commitment: BytesN<32>,
    ) -> Result<(), Error> {
        if amount_out <= 0 {
            return Err(Error::ZeroAmount);
        }
        if !(Self::canon(&root) && Self::canon(&nullifier) && Self::canon(&change_commitment)) {
            return Err(Error::NonCanonical);
        }
        let cfg = Self::cfg(&e);
        if !Self::denom_ok(&cfg, amount_out) {
            return Err(Error::BadDenom);
        }
        if !Self::root_known(&e, Tree::Usdc, &root) {
            return Err(Error::UnknownRoot);
        }
        Self::not_spent(&e, &nullifier)?;
        let recipient_field = Self::encode_address(&e, &to);
        let mut pi = Bytes::new(&e);
        Self::put_bn(&e, &mut pi, &root);
        Self::put_bn(&e, &mut pi, &nullifier);
        Self::put_u(&e, &mut pi, amount_out as u128);
        Self::put_bn(&e, &mut pi, &recipient_field);
        Self::put_bn(&e, &mut pi, &change_commitment);
        if !VerifierClient::new(&e, &cfg.verifier).verify_proof(&CT_WITHDRAW, &pi, &proof) {
            return Err(Error::BadProof);
        }
        Self::spend(&e, &nullifier);
        TokenClient::new(&e, &cfg.usdc).transfer(&e.current_contract_address(), &to, &amount_out);
        // the unspent remainder stays shielded as a change note appended to the USDC tree
        Self::append(&e, Tree::Usdc, &change_commitment)?;
        Withdrawn { nullifier, to, amount: amount_out, change_commitment }.publish(&e);
        Ok(())
    }

    pub fn config(e: Env) -> Config {
        Self::cfg(&e)
    }
    /// Current Merkle root of a tree.
    pub fn root(e: Env, tree: Tree) -> BytesN<32> {
        let roots: Vec<BytesN<32>> = e.storage().instance().get(&DataKey::Roots(tree)).unwrap();
        roots.last().unwrap()
    }
    /// Next free leaf index of a tree (number of leaves appended so far).
    pub fn next_index(e: Env, tree: Tree) -> u32 {
        e.storage().instance().get(&DataKey::NextIndex(tree)).unwrap_or(0)
    }

    // --- shared checks ---
    fn cfg(e: &Env) -> Config {
        e.storage().instance().get(&DataKey::Config).unwrap()
    }
    fn guard(e: &Env, tree: Tree, root: &BytesN<32>, nullifier: &BytesN<32>) -> Result<(), Error> {
        if !Self::root_known(e, tree, root) {
            return Err(Error::UnknownRoot);
        }
        Self::not_spent(e, nullifier)
    }
    fn not_spent(e: &Env, nullifier: &BytesN<32>) -> Result<(), Error> {
        if e.storage().persistent().has(&DataKey::Nullifier(nullifier.clone())) {
            return Err(Error::NullifierUsed);
        }
        Ok(())
    }
    fn spend(e: &Env, nullifier: &BytesN<32>) {
        let k = DataKey::Nullifier(nullifier.clone());
        e.storage().persistent().set(&k, &true);
        // a spent nullifier must never expire, or the note could be re-spent; bump its TTL aggressively
        e.storage().persistent().extend_ttl(&k, STATE_TTL, STATE_TTL);
    }
    // The live per-share basket NAV, read from on-chain state and pinned as the proof's `nav` public input
    // (the spender cannot choose it). basket.nav() prices through the oracle, which reverts on a stale
    // price, so a stale NAV reverts the whole call -- staleness is enforced transitively.
    fn read_nav(e: &Env, cfg: &Config) -> Result<i128, Error> {
        let p = BasketClient::new(e, &cfg.basket).nav().nav_per_share;
        if p <= 0 {
            return Err(Error::OffNav);
        }
        Ok(p)
    }
    // canonical 248-bit form: the top byte must be zero, so each field element has a UNIQUE 32-byte
    // encoding. Without this, n, n+r, n+2r ... all reduce to the same field element at the verifier but
    // are DISTINCT nullifier/commitment keys here -> the same proof could be replayed to multi-spend.
    fn canon(b: &BytesN<32>) -> bool {
        b.to_array()[0] == 0
    }

    // A PUBLIC boundary amount is allowed iff no denomination set is configured (empty = feature off) or
    // it exactly equals one of the configured denominations. Enforcing this on deposit.amount and
    // withdraw.amount_out makes every cleartext on-chain amount uniform, so deposits and withdrawals can
    // no longer be re-linked by their value -- the anonymity set is everyone who used the same denom.
    fn denom_ok(cfg: &Config, amount: i128) -> bool {
        if cfg.denoms.is_empty() {
            return true;
        }
        for d in cfg.denoms.iter() {
            if d == amount {
                return true;
            }
        }
        false
    }

    // --- public-input encoding ---
    fn put_bn(e: &Env, pi: &mut Bytes, b: &BytesN<32>) {
        pi.append(&Bytes::from_array(e, &b.to_array()));
    }
    fn put_u(e: &Env, pi: &mut Bytes, v: u128) {
        let mut buf = [0u8; 32];
        buf[16..32].copy_from_slice(&v.to_be_bytes());
        pi.append(&Bytes::from_array(e, &buf));
    }
    // canonical Address -> 248-bit field: keccak256 of the address XDR, top byte zeroed to fit the field
    fn encode_address(e: &Env, a: &Address) -> BytesN<32> {
        Self::trunc(e, &e.crypto().keccak256(&a.clone().to_xdr(e)).to_array())
    }

    // --- keccak-truncated hash (matches the circuits) ---
    fn trunc(e: &Env, h: &[u8; 32]) -> BytesN<32> {
        let mut out = [0u8; 32];
        out[1..32].copy_from_slice(&h[1..32]); // drop top byte -> 248-bit
        BytesN::from_array(e, &out)
    }
    fn hash2(e: &Env, a: &BytesN<32>, b: &BytesN<32>) -> BytesN<32> {
        let mut buf = Bytes::from_array(e, &a.to_array());
        buf.append(&Bytes::from_array(e, &b.to_array()));
        Self::trunc(e, &e.crypto().keccak256(&buf).to_array())
    }

    // --- on-chain incremental Merkle ---
    // Z[0]=0, Z[i+1]=hash2(Z[i],Z[i]); returns [Z[0]..Z[DEPTH-1]].
    fn zeros_vec(e: &Env) -> Vec<BytesN<32>> {
        let mut v = Vec::new(e);
        let mut z = BytesN::from_array(e, &[0u8; 32]);
        let mut i = 0;
        while i < DEPTH {
            v.push_back(z.clone());
            z = Self::hash2(e, &z, &z);
            i += 1;
        }
        v
    }
    fn tree_init(e: &Env, tree: Tree) {
        let zeros = Self::zeros_vec(e);
        e.storage().instance().set(&DataKey::Filled(tree), &zeros);
        e.storage().instance().set(&DataKey::NextIndex(tree), &0u32);
        // empty-tree root = Z[DEPTH] = hash2(Z[DEPTH-1], Z[DEPTH-1])
        let top = zeros.get(DEPTH - 1).unwrap();
        let empty_root = Self::hash2(e, &top, &top);
        let mut roots: Vec<BytesN<32>> = Vec::new(e);
        roots.push_back(empty_root);
        e.storage().instance().set(&DataKey::Roots(tree), &roots);
    }
    fn append(e: &Env, tree: Tree, leaf: &BytesN<32>) -> Result<(), Error> {
        let idx: u32 = e.storage().instance().get(&DataKey::NextIndex(tree)).unwrap();
        if idx >= (1u32 << DEPTH) {
            return Err(Error::TreeFull);
        }
        let zeros = Self::zeros_vec(e);
        let mut filled: Vec<BytesN<32>> = e.storage().instance().get(&DataKey::Filled(tree)).unwrap();
        let mut cur = leaf.clone();
        let mut i = idx;
        let mut level = 0u32;
        while level < DEPTH {
            if i % 2 == 0 {
                filled.set(level, cur.clone());
                cur = Self::hash2(e, &cur, &zeros.get(level).unwrap());
            } else {
                cur = Self::hash2(e, &filled.get(level).unwrap(), &cur);
            }
            i /= 2;
            level += 1;
        }
        e.storage().instance().set(&DataKey::Filled(tree), &filled);
        e.storage().instance().set(&DataKey::NextIndex(tree), &(idx + 1));
        let mut roots: Vec<BytesN<32>> = e.storage().instance().get(&DataKey::Roots(tree)).unwrap();
        roots.push_back(cur);
        while roots.len() > ROOT_RING {
            roots.pop_front();
        }
        e.storage().instance().set(&DataKey::Roots(tree), &roots);
        e.storage().instance().extend_ttl(STATE_TTL, STATE_TTL); // keep tree/config state alive
        Ok(())
    }
    fn root_known(e: &Env, tree: Tree, root: &BytesN<32>) -> bool {
        let roots: Vec<BytesN<32>> = e.storage().instance().get(&DataKey::Roots(tree)).unwrap_or(Vec::new(e));
        roots.iter().any(|r| &r == root)
    }
}
