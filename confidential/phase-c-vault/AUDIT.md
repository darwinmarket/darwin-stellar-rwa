# Shielded Vault — audit readiness

Testnet R&D. This is NOT audited and must not hold real assets until a third-party audit of the circuits,
the contract, and the proving/trusted-setup stack is complete. This file scopes what an auditor should
review and states the trust assumptions and known limitations honestly.

## Scope
- `contracts/shielded-vault/src/lib.rs` — the Soroban vault (deposit/buy/sell/withdraw, nullifier set,
  two on-chain incremental Merkle trees, NAV band, recipient binding).
- `circuits/{deposit,buy,sell,withdraw}` — Noir circuits (keccak-truncated Merkle, value conservation,
  nullifier derivation, range checks).
- `circuits/scripts/note_crypto.py` — the off-chain note crypto the client must match.
- Out of scope: the OZ UltraHonk verifier contract (audit upstream), the Reflector/Darwin oracle and the
  Darwin basket (audited separately), the relayer service.

## What the design defends against (and how)
- **Double-spend** — each spend publishes a nullifier `hash2(secret, leaf_index)`; the contract stores a
  nullifier set and rejects reuse (`#3 NullifierUsed`). Tested on-chain + unit.
- **Mint-from-nothing** — `deposit` verifies a ZK proof binding the note's hidden value to the PUBLIC
  amount locked (`[amount, commitment]`); claiming a larger note than locked fails (`#4 BadProof`).
- **Value wraparound** — every amount is range-checked to 96 bits in-circuit, so the conservation
  identity holds over the integers (the field modulus is ~254 bits; products stay well below it).
- **Root forgery** — the contract owns the Merkle trees and computes each root itself with the same
  keccak-truncated hash the circuits use; it only accepts roots from its recent-roots ring. A prover
  cannot invent a root.
- **NAV manipulation** — `buy`/`sell` require `nav` within `nav_band_bps` of the live basket NAV
  (`basket.nav()`), which prices through the oracle; a stale oracle price reverts (`#3 StalePrice`),
  so staleness is enforced transitively.
- **Recipient redirection** — `withdraw` derives the recipient public input on-chain from `to` (keccak of
  its XDR); a proof made for one recipient cannot be redirected.

## Trust assumptions (must be reviewed)
1. **UltraHonk / KZG trusted setup** — proofs rely on a universal SRS (powers of tau). The ceremony's
   integrity is assumed. Not transparent (no per-circuit ceremony, but the SRS is a trust root).
2. **Verifier + VK registration** — the vault trusts `config.verifier` and whoever registered its VKs
   (admin). A wrong VK would accept invalid proofs. VK registration is admin-gated; review the admin key
   custody and consider immutability / governance.
3. **keccak-truncation to 248 bits** — dropping the top byte gives ~248-bit collision resistance for leaf
   commitments and nullifiers. Review whether 248 bits is acceptable for the lifetime/number of notes
   (birthday bound ~2^124).
4. **Oracle / basket honesty** — the NAV band is only as good as `basket.nav()` and the oracle feeds.

## Known limitations / what to scrutinize (NOT production-ready)
- **Privacy, not just soundness** — deposit amounts and the depositor are PUBLIC; the anonymity set is the
  set of similar deposits. Without uniform denominations, a large pool, and relayer diversity, timing +
  amount correlation can de-anonymize. This is the biggest open item and is design-level, not a bug.
- **Fee/rounding** — conservation is an exact identity (`==`). Fees that don't divide evenly are not
  modeled with a rounding band here; `buy`/`sell` need a floor/ceil tolerance with a bounded dust term.
- **Nullifier domain separation** — USDC-note and share-note nullifiers share one namespace
  (`hash2(secret, index)`); review whether a domain tag per tree is needed.
- **DoS / cost** — depth 20 means ~20 keccak host calls per append and per on-chain verify path; review
  gas/resource limits and the recent-roots ring size vs. prover latency.
- **Storage / TTL** — the nullifier set and tree state use persistent/instance storage; review TTL bumping
  and archival for a long-lived deployment.
- **Deposit auth vs. privacy** — `deposit` is owner-signed (it pulls USDC); only spends are relayer-able.

## Reproduce / verify
- Contract tests: `cd contracts/shielded-vault && cargo test` (15 tests).
- Circuit tests: `cd circuits && nargo test` (7 tests).
- On-chain smokes + the keccak/Merkle match: see `ONCHAIN.md` and `circuits/scripts/note_crypto.py`.
