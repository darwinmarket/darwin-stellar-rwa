# Third-party audit — engagement packet

The internal work is done and twice-reviewed (see INTERNAL-REVIEW.md); the remaining item ("puis audit
tiers") is a **professional external audit**, which is a human engagement — it cannot be self-performed.
This packet makes commissioning one a single step. Mainnet / real assets are gated on its completion.

## What to send an auditor
- **Repo / branch / commit:** `darwin-miden/darwin-stellar`, branch `feat/confidential`, commit `fa0daf1`.
- **In scope:** `confidential/phase-c-vault/contracts/shielded-vault/` (Soroban) + `circuits/{deposit,buy,
  sell,withdraw}` (Noir) + `circuits/scripts/note_crypto.py` (client crypto that must match on-chain).
- **Out of scope (audit upstream separately):** the OpenZeppelin/Nethermind UltraHonk verifier contract,
  the Reflector/Darwin oracle, the Darwin basket, the UltraHonk/KZG trusted-setup (SRS) ceremony.
- **Build + test:** `cd contracts/shielded-vault && cargo test` (11 tests) ; `cd circuits && nargo test`
  (7 tests) ; toolchain: rustc 1.99, stellar-cli 28.1, nargo 1.0.0-beta.9, bb 0.87.0.
- **Live reference:** ONCHAIN.md (every testnet tx), deployed.testnet.json (addresses).

## Hand the auditor the prior findings (don't re-tread)
INTERNAL-REVIEW.md documents two independent review rounds: C1 (canonicality / proof-replay) and H2
(prover-chosen NAV) were found and fixed; a second round confirmed C1/H2/M3/L4 correct+complete and fixed
two defense-in-depth Lows (L-a in-circuit fee bound, L-b constructor fee check). Ask the auditor to
independently confirm or refute these, not restate them.

## Specific questions for the auditor to answer
1. Is the keccak256-truncated-to-248-bit commitment/nullifier scheme's collision resistance (~2^124
   birthday bound) acceptable for the intended note volume + lifetime?
2. Is "top byte == 0" canonicality truly sufficient against all non-canonical BN254 encodings at the
   deployed UltraHonk verifier (confirm the verifier's public-input reduction behaviour)?
3. Are the floor-conservation inequalities (buy/sell) sound for the full input domain (no mint in either
   direction; bit bounds vs. the field modulus)?
4. Privacy / deanonymisation: public deposit amounts, timing correlation, anonymity-set size, relayer
   trust — quantify the real leakage and recommend denominations / mixing policy.
5. Soroban-specific: reentrancy guarantees relied on, storage-TTL/archival edge cases, resource limits at
   depth 20, admin-key custody for VK registration.
6. Economic: the vault mints NAV-priced share notes but holds pooled USDC and does not itself deploy
   capital into the basket — assess collateralisation vs. live NAV.

## Suggested firms (ZK-circuit + Soroban experience)
Veridise, Zellic, OtterSec, zkSecurity, Trail of Bits. Request coverage of BOTH the Noir circuits and the
Soroban contract (some firms sub-specialise). Expect a trusted-setup / SRS review as part of it.

## Deliverable expected
A written report with severity-ranked findings, a fix-verification pass, and a sign-off gating mainnet.

## Ready-to-send outreach (copy-paste to the firms above)
> Subject: Audit request — ZK shielded vault (Noir circuits + Soroban contract), ~1.2k LoC
>
> Hi [firm],
> We'd like a security audit of a zero-knowledge confidential vault on Stellar/Soroban before mainnet.
> Scope: 4 Noir circuits (deposit/buy/sell/withdraw, UltraHonk) + one Soroban contract (two on-chain
> incremental Merkle trees, nullifier set, pinned-NAV pricing, keccak-truncated commitments). ~1.2k LoC
> total. Repo access on request; branch `feat/confidential`, commit `24fb1c8`.
> We've done two internal review rounds (findings + fixes documented) and want independent verification +
> a sign-off gating mainnet, covering BOTH the circuits and the contract, plus the UltraHonk/KZG
> trusted-setup assumptions. Build + tests run in minutes (cargo test / nargo test). Testnet deployment
> with every tx logged is available as a reference.
> Could you share availability, scope/fee estimate, and turnaround? Happy to send the engagement packet
> (scope, prior findings, specific questions). Thanks.

Fill [firm], attach AUDIT-ENGAGEMENT.md + INTERNAL-REVIEW.md, send. That is the single remaining action,
and it is a human one.
