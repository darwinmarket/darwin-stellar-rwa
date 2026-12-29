#![no_std]
//! Darwin Shielded Vault (prototype).
//!
//! Confidential deposit -> NAV-priced private shares -> private redeem, via zero-knowledge proofs
//! (UltraHonk) over note commitments. Observers see only commitments, nullifiers and roots.
//!
//! The ZK verification is REAL: `buy`/`sell`/`withdraw` each encode the circuit's public inputs and call
//! a deployed UltraHonk verifier (`config.verifier`) whose `verify_proof` returned `true` on-chain for the
//! shielded-buy circuit (see ../ONCHAIN.md). The verifier's VKs and the proofs are keccak-oracle
//! (--oracle_hash keccak), which is what the on-chain verifier recomputes.
//!
//! The NAV band is REAL: `nav_in_band` reads the Reflector oracle (`config.oracle`) and rejects a `nav`
//! outside `nav_band_bps` of the reference token's price. The Address<->Field binding is REAL: `withdraw`
//! derives the recipient public input on-chain from `to` (keccak of its XDR, 248-bit), so a proof cannot
//! be redirected. Still TODO: maintain the Merkle tree ON-CHAIN with the circuit's hash so a submitted
//! root is provably the contract's own (today it keeps a ring of recently submitted roots). Testnet R&D only.

use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    token::TokenClient, xdr::ToXdr, Address, Bytes, BytesN, Env, Vec,
};

const ROOT_RING: u32 = 32; // how many recent roots stay acceptable
// verifier circuit-type slots (match register_verification_key on config.verifier)
const CT_WITHDRAW: u32 = 1;
const CT_BUY: u32 = 2;
const CT_SELL: u32 = 3;

#[contractclient(name = "VerifierClient")]
pub trait VerifierInterface {
    fn verify_proof(circuit_type: u32, public_inputs: Bytes, proof: Bytes) -> bool;
}

#[contractclient(name = "OracleClient")]
pub trait OracleInterface {
    fn price(token: Address) -> i128;
    fn decimals() -> u32;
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
    pub verifier: Address, // UltraHonk verifier contract (OZ confidential_verifier_example)
    pub oracle: Address,   // NAV oracle (Reflector)
    pub fee_bps: u32,
    pub nav_ref: Address,  // token whose oracle price anchors the NAV band
    pub nav_band_bps: u32, // allowed NAV deviation from the oracle price, in bps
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
    /// `new_root` is the USDC-tree root after appending `commitment`.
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

    /// Spend a USDC note -> mint a confidential share note at the public NAV. Public inputs:
    /// [root, nullifier, share_commitment, nav, fee_bps]. Nothing about the buyer or the spent note is revealed.
    pub fn buy(
        e: Env, proof: Bytes, root: BytesN<32>, nullifier: BytesN<32>, share_commitment: BytesN<32>,
        nav: i128, fee_bps: u32, new_share_root: BytesN<32>,
    ) -> Result<(), Error> {
        let cfg = Self::cfg(&e);
        if fee_bps != cfg.fee_bps {
            return Err(Error::WrongFee);
        }
        Self::guard(&e, &cfg, DataKey::UsdcRoots, &root, nav, &nullifier)?;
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
        Self::push_root(&e, DataKey::ShareRoots, new_share_root);
        Bought { nullifier, share_commitment }.publish(&e);
        Ok(())
    }

    /// Spend a share note -> mint a confidential USDC note at the public NAV. Public inputs:
    /// [root, nullifier, usdc_commitment, nav, fee_bps].
    pub fn sell(
        e: Env, proof: Bytes, root: BytesN<32>, nullifier: BytesN<32>, usdc_commitment: BytesN<32>,
        nav: i128, fee_bps: u32, new_usdc_root: BytesN<32>,
    ) -> Result<(), Error> {
        let cfg = Self::cfg(&e);
        if fee_bps != cfg.fee_bps {
            return Err(Error::WrongFee);
        }
        Self::guard(&e, &cfg, DataKey::ShareRoots, &root, nav, &nullifier)?;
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
        Self::push_root(&e, DataKey::UsdcRoots, new_usdc_root);
        Sold { nullifier, usdc_commitment }.publish(&e);
        Ok(())
    }

    /// Spend a USDC note -> release PUBLIC usdc to `to`. Public inputs: [root, nullifier, amount_out, recipient].
    /// The recipient public input is the CONTRACT's canonical encoding of `to`, so a proof made for one
    /// recipient cannot be redirected to another (the Address<->Field binding).
    pub fn withdraw(
        e: Env, proof: Bytes, root: BytesN<32>, nullifier: BytesN<32>, amount_out: i128,
        to: Address,
    ) -> Result<(), Error> {
        if amount_out <= 0 {
            return Err(Error::ZeroAmount);
        }
        let cfg = Self::cfg(&e);
        if !Self::root_known(&e, DataKey::UsdcRoots, &root) {
            return Err(Error::UnknownRoot);
        }
        Self::not_spent(&e, &nullifier)?;
        let recipient_field = Self::encode_address(&e, &to);
        let mut pi = Bytes::new(&e);
        Self::put_bn(&e, &mut pi, &root);
        Self::put_bn(&e, &mut pi, &nullifier);
        Self::put_u(&e, &mut pi, amount_out as u128);
        Self::put_bn(&e, &mut pi, &recipient_field);
        if !VerifierClient::new(&e, &cfg.verifier).verify_proof(&CT_WITHDRAW, &pi, &proof) {
            return Err(Error::BadProof);
        }
        Self::spend(&e, &nullifier);
        TokenClient::new(&e, &cfg.usdc).transfer(&e.current_contract_address(), &to, &amount_out);
        Withdrawn { nullifier, to, amount: amount_out }.publish(&e);
        Ok(())
    }

    pub fn config(e: Env) -> Config {
        Self::cfg(&e)
    }

    // --- internals ---
    fn cfg(e: &Env) -> Config {
        e.storage().instance().get(&DataKey::Config).unwrap()
    }
    // shared pre-checks for buy/sell: root known, nav in band, nullifier fresh
    fn guard(e: &Env, cfg: &Config, key: DataKey, root: &BytesN<32>, nav: i128, nullifier: &BytesN<32>) -> Result<(), Error> {
        if !Self::root_known(e, key, root) {
            return Err(Error::UnknownRoot);
        }
        if !Self::nav_in_band(e, cfg, nav) {
            return Err(Error::OffNav);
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
        e.storage().persistent().set(&DataKey::Nullifier(nullifier.clone()), &true);
    }
    fn put_bn(e: &Env, pi: &mut Bytes, b: &BytesN<32>) {
        pi.append(&Bytes::from_array(e, &b.to_array()));
    }
    // append an unsigned integer as a 32-byte big-endian BN254 field element
    fn put_u(e: &Env, pi: &mut Bytes, v: u128) {
        let mut buf = [0u8; 32];
        buf[16..32].copy_from_slice(&v.to_be_bytes());
        pi.append(&Bytes::from_array(e, &buf));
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
    // nav must sit within nav_band_bps of the oracle's current price for the reference token
    fn nav_in_band(e: &Env, cfg: &Config, nav: i128) -> bool {
        let p = OracleClient::new(e, &cfg.oracle).price(&cfg.nav_ref);
        if p <= 0 {
            return false;
        }
        let band = p * (cfg.nav_band_bps as i128) / 10000;
        nav >= p - band && nav <= p + band
    }
    // canonical Address -> BN254 field: keccak256 of the address XDR, truncated to 248 bits (top byte
    // zeroed) so it always fits a field element. The prover derives the recipient the same way.
    fn encode_address(e: &Env, a: &Address) -> BytesN<32> {
        let h = e.crypto().keccak256(&a.clone().to_xdr(e)).to_array();
        let mut buf = [0u8; 32];
        buf[1..32].copy_from_slice(&h[1..32]);
        BytesN::from_array(e, &buf)
    }
}
