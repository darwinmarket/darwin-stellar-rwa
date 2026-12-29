#![no_std]
//! Darwin Shielded Vault (prototype).
//!
//! Confidential deposit -> NAV-priced private shares -> private redeem, via zero-knowledge proofs
//! (UltraHonk) over note commitments. Observers see only commitments, nullifiers and roots. This
//! build is structurally complete and compiles; the ZK verify call and the on-chain incremental
//! Merkle tree are marked TODO -- production must (a) verify each proof through the UltraHonk verifier
//! with the circuit's public inputs, and (b) maintain the tree on-chain with the SAME hash the Noir
//! circuits use (Poseidon2 host function) so a submitted root is provably the contract's own.
//! Testnet R&D only.

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token::TokenClient, Address,
    Bytes, BytesN, Env, Vec,
};

const ROOT_RING: u32 = 32; // how many recent roots stay acceptable

#[contracterror]
#[derive(Copy, Clone, PartialEq, Eq, Debug)]
pub enum Error {
    ZeroAmount = 1,
    UnknownRoot = 2,
    NullifierUsed = 3,
    BadProof = 4,
    OffNav = 5,
    WrongFee = 6,
}

#[contracttype]
pub enum DataKey {
    Config,
    UsdcRoots,
    ShareRoots,
    Nullifier(BytesN<32>),
}

#[contracttype]
#[derive(Clone)]
pub struct Config {
    pub usdc: Address,     // USDC SAC
    pub verifier: Address, // UltraHonk verifier contract
    pub oracle: Address,   // NAV oracle (Reflector)
    pub fee_bps: u32,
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

#[contract]
pub struct ShieldedVault;

#[contractimpl]
impl ShieldedVault {
    pub fn __constructor(e: Env, cfg: Config) {
        e.storage().instance().set(&DataKey::Config, &cfg);
        let empty: Vec<BytesN<32>> = Vec::new(&e);
        e.storage().instance().set(&DataKey::UsdcRoots, &empty);
        e.storage().instance().set(&DataKey::ShareRoots, &empty);
    }

    /// Lock a PUBLIC usdc amount into a fresh USDC note `commitment` the depositor controls.
    /// `new_root` is the USDC-tree root after appending `commitment`. (TODO: compute the tree on-chain
    /// with Poseidon2 instead of trusting the caller's root; and verify a deposit proof binding
    /// `amount` <-> `commitment`.)
    pub fn deposit(e: Env, from: Address, amount: i128, commitment: BytesN<32>, new_root: BytesN<32>) -> Result<(), Error> {
        from.require_auth();
        if amount <= 0 {
            return Err(Error::ZeroAmount);
        }
        let cfg = Self::cfg(&e);
        TokenClient::new(&e, &cfg.usdc).transfer(&from, &e.current_contract_address(), &amount);
        Self::push_root(&e, DataKey::UsdcRoots, new_root);
        Deposited { commitment, amount }.publish(&e);
        Ok(())
    }

    /// Spend a USDC note -> mint a confidential share note at the public NAV. Nothing about the buyer,
    /// the spent note, or (beyond nav) the amounts is revealed.
    pub fn buy(
        e: Env,
        proof: Bytes,
        root: BytesN<32>,
        nullifier: BytesN<32>,
        share_commitment: BytesN<32>,
        nav: i128,
        fee_bps: u32,
        new_share_root: BytesN<32>,
    ) -> Result<(), Error> {
        let cfg = Self::cfg(&e);
        if fee_bps != cfg.fee_bps {
            return Err(Error::WrongFee);
        }
        if !Self::root_known(&e, DataKey::UsdcRoots, &root) {
            return Err(Error::UnknownRoot);
        }
        if !Self::nav_in_band(&e, &cfg, nav) {
            return Err(Error::OffNav);
        }
        let nk = DataKey::Nullifier(nullifier.clone());
        if e.storage().persistent().has(&nk) {
            return Err(Error::NullifierUsed);
        }
        // public inputs = canonical [root, nullifier, share_commitment, nav, fee_bps]
        if !Self::verify(&e, &cfg, 2 /* Transfer/Buy circuit */, &proof) {
            return Err(Error::BadProof);
        }
        e.storage().persistent().set(&nk, &true);
        Self::push_root(&e, DataKey::ShareRoots, new_share_root);
        Bought { nullifier, share_commitment }.publish(&e);
        Ok(())
    }

    // sell(...) / withdraw(...): mirror of buy, releasing USDC via the SAC to a chosen (fresh) address.

    pub fn config(e: Env) -> Config {
        Self::cfg(&e)
    }

    // --- internals ---
    fn cfg(e: &Env) -> Config {
        e.storage().instance().get(&DataKey::Config).unwrap()
    }
    fn push_root(e: &Env, key: DataKey, root: BytesN<32>) {
        let mut roots: Vec<BytesN<32>> = e.storage().instance().get(&key).unwrap_or(Vec::new(e));
        roots.push_back(root);
        while roots.len() > ROOT_RING {
            roots.pop_front();
        }
        e.storage().instance().set(&key, &roots);
    }
    fn root_known(e: &Env, key: DataKey, root: &BytesN<32>) -> bool {
        let roots: Vec<BytesN<32>> = e.storage().instance().get(&key).unwrap_or(Vec::new(e));
        roots.iter().any(|r| &r == root)
    }
    fn nav_in_band(_e: &Env, _cfg: &Config, _nav: i128) -> bool {
        true // TODO: read the oracle, enforce staleness + a price band
    }
    fn verify(_e: &Env, _cfg: &Config, _circuit: u32, _proof: &Bytes) -> bool {
        true // TODO: UltraHonkVerifierClient::new(e, &cfg.verifier).verify(circuit, proof, public_inputs)
    }
}
