#![no_std]
//! Darwin Shielded Vault (prototype skeleton).
//!
//! Confidential deposit -> NAV-priced private shares -> private redeem, via zero-knowledge proofs
//! verified on-chain by the UltraHonk verifier. Observers see commitments, nullifiers and roots only.
//! This is an R&D skeleton: the Merkle append, nullifier storage, verifier call and oracle band check
//! are sketched with the real control flow but elided crypto/storage detail. Testnet only.

use soroban_sdk::{contract, contracterror, contractimpl, contracttype, Address, Bytes, BytesN, Env, Vec};

#[contracterror]
#[derive(Copy, Clone)]
pub enum Error {
    UnknownRoot = 1,
    NullifierUsed = 2,
    BadProof = 3,
    StaleOrOffNav = 4,
    WrongFee = 5,
}

#[contracttype]
pub enum Key {
    Config,
    RecentRoots,      // ring buffer of recent USDC-tree roots
    ShareRoot,        // current share-tree root
    Nullifier(BytesN<32>),
}

#[contracttype]
#[derive(Clone)]
pub struct Config {
    pub usdc: Address,      // USDC SAC
    pub verifier: Address,  // UltraHonk verifier contract
    pub oracle: Address,    // NAV oracle (Reflector)
    pub fee_bps: u32,
}

#[contract]
pub struct ShieldedVault;

#[contractimpl]
impl ShieldedVault {
    pub fn __constructor(e: Env, cfg: Config) {
        e.storage().instance().set(&Key::Config, &cfg);
        // TODO: init empty Merkle trees (USDC + shares) and their roots.
    }

    /// Lock a PUBLIC usdc amount into a fresh USDC note `commitment` the depositor controls.
    pub fn deposit(e: Env, from: Address, amount: i128, commitment: BytesN<32>, proof: Bytes) {
        from.require_auth();
        let cfg = Self::cfg(&e);
        // pull USDC in (public amount)
        // TokenClient::new(&e, &cfg.usdc).transfer(&from, &e.current_contract_address(), &amount);
        // verify the deposit proof binds `amount` <-> `commitment` (public inputs: amount, commitment)
        let _ = Self::verify(&e, &cfg, 0 /*Deposit*/, &proof, /*public inputs*/ &Bytes::new(&e));
        // append `commitment` to the USDC tree, advance + record the new root in the recent-roots ring.
        let _ = commitment;
    }

    /// Spend a USDC note -> mint a confidential share note at the public NAV. Nothing about the buyer leaks.
    pub fn buy(
        e: Env,
        proof: Bytes,
        root: BytesN<32>,
        nullifier: BytesN<32>,
        share_commitment: BytesN<32>,
        nav: i128,
        fee_bps: u32,
    ) -> Result<(), Error> {
        let cfg = Self::cfg(&e);
        if fee_bps != cfg.fee_bps { return Err(Error::WrongFee); }
        if !Self::is_recent_root(&e, &root) { return Err(Error::UnknownRoot); }
        if !Self::nav_in_band(&e, &cfg, nav) { return Err(Error::StaleOrOffNav); }
        if e.storage().persistent().has(&Key::Nullifier(nullifier.clone())) { return Err(Error::NullifierUsed); }

        // public inputs = canonical concat [root, nullifier, share_commitment, nav, fee_bps]
        let pi = Self::encode_public_inputs(&e, &root, &nullifier, &share_commitment, nav, fee_bps);
        if !Self::verify(&e, &cfg, 2 /*Transfer/Buy*/, &proof, &pi) { return Err(Error::BadProof); }

        e.storage().persistent().set(&Key::Nullifier(nullifier), &true);
        // append `share_commitment` to the share tree, advance ShareRoot.
        let _ = share_commitment;
        Ok(())
    }

    // sell(...) / withdraw(...): mirror of buy, releasing USDC via the SAC to a chosen address.

    // --- helpers (sketched) ---
    fn cfg(e: &Env) -> Config { e.storage().instance().get(&Key::Config).unwrap() }
    fn is_recent_root(_e: &Env, _root: &BytesN<32>) -> bool { true /* TODO: check the recent-roots ring */ }
    fn nav_in_band(_e: &Env, _cfg: &Config, _nav: i128) -> bool { true /* TODO: compare to oracle, staleness+band */ }
    fn encode_public_inputs(e: &Env, _root: &BytesN<32>, _n: &BytesN<32>, _c: &BytesN<32>, _nav: i128, _fee: u32) -> Bytes {
        // 32-byte big-endian BN254 field elements, in the circuit's order, canonicality-checked.
        Bytes::new(e) // TODO
    }
    fn verify(_e: &Env, _cfg: &Config, _circuit: u32, _proof: &Bytes, _public_inputs: &Bytes) -> bool {
        // UltraHonkVerifierClient::new(e, &cfg.verifier).verify_proof(circuit_type, proof, public_inputs)
        true // TODO: call the verifier contract
    }
    #[allow(dead_code)]
    fn roots(e: &Env) -> Vec<BytesN<32>> { e.storage().instance().get(&Key::RecentRoots).unwrap_or(Vec::new(e)) }
}
