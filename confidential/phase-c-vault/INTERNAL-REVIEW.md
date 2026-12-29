# Internal security review + fixes (2026-10-26)

This is an **independent, adversarial INTERNAL review** (a fresh reviewer with no prior context audited the
circuits + contract). It is **not** a professional third-party audit and does not substitute for one (see
AUDIT.md). It did, however, find two real vulnerabilities the first pass missed; both are now fixed.

## Findings and status

### C1 — CRITICAL — proof-replay multi-spend via non-canonical field encodings — **FIXED**
The contract took `nullifier`/`root`/commitments as raw `BytesN<32>` and used the raw bytes both as the
verifier's field input and as the nullifier storage key, with no canonicality check. UltraHonk reduces each
32-byte public input mod the scalar field `r`, so `n`, `n+r`, `n+2r`, … all verify the *same* proof but are
*distinct* storage keys — an attacker replays one proof 4–5× (varying only the nullifier encoding) to
withdraw/buy multiple times. The project's own README called byte-uniqueness a security boundary; the code
didn't enforce it.
**Fix:** `canon()` rejects any field-valued input whose top byte is nonzero (every honest value is 248-bit,
so the 248-bit representative is unique). Applied to every `nullifier`/`root`/commitment on deposit/buy/
sell/withdraw (`lib.rs`), error `#8 NonCanonical`. Unit test `non_canonical_input_is_rejected`.

### H2 — HIGH — prover-chosen NAV within the band → risk-free round-trip drain — **FIXED**
`nav` was a caller-supplied public input only checked to be *within* `nav_band_bps` of the real NAV. An
attacker bought at `p−band` (max shares) and sold at `p+band` (max USDC): with band 5% / fee 0 that is
`+10.5%` risk-free per cycle, repeatable until the pool drains (profitable whenever band > fee).
**Fix:** NAV is no longer caller-supplied. `buy`/`sell` read the live per-share NAV from `basket.nav()` and
pin it as the proof's `nav` public input, so the spender cannot choose a price. Value conservation is now a
**floor** (`shares_out = floor(amount·PRICE_SCALE·(1−fee)/nav)`; dust stays in the pool). The band is gone.

### M3 — MEDIUM — no TTL management → state archives (liveness/DoS) — **FIXED**
Nothing bumped storage TTL; instance state (config, both trees, root ring) and nullifier entries would
archive over time, bricking the contract / forcing restores. (The review correctly *denied* the prompt's
"archived nullifier → silent replay" theory: Soroban cannot read an archived persistent entry as absent,
so a spent nullifier does not resurrect; the real issue is liveness.)
**Fix:** `extend_ttl` on instance storage in `append` (every state change) and on each nullifier in
`spend`, to `STATE_TTL` (~6 months); a keeper re-bumps. Restore procedure documented in AUDIT.md.

### L4 — LOW — shared nullifier namespace across trees (self-DoS) — **FIXED**
`nullifier = hash2(secret, index)` had no tree tag, so a USDC note and a share note sharing (secret, index)
could collide (self-inflicted unspendable note; not attacker-triggerable).
**Fix:** `nullifier = hash3(secret, index, tag)` with `tag=1` (USDC) / `tag=2` (SHARE) in the circuits.

### L5 — LOW — interactions-before-effects ordering — **mitigated by Soroban**
`buy`/`sell` call the external verifier before `spend`/`append`. Soroban's host **disallows reentrancy by
default** (a contract cannot be re-entered within its own call stack), so the double-mint this would enable
on an EVM-style chain is not reachable here; it is only a concern if a trusted-configured callee
(verifier/basket/token) were itself malicious — which already breaks the trust model. Left as-is; noted.

### L6 — LOW — non-canonical commitments appended → unspendable (self-loss) — **FIXED by C1**
The canonicality check now also covers `commitment`/`change_commitment`.

## Confirmed NOT exploitable (by the review)
Mint-from-nothing (deposit binding is sound), field wraparound (96-bit range checks; worst product ≪ r),
root forgery / membership (contract-owned trees, keccak-trunc roots, recent-ring only), recipient
redirection (on-chain `encode_address`), normal double-spend (nullifier set) — all hold. Value conservation
has no rounding-gain direction (now floor, dust to the pool).

## Still required before real assets
A **professional third-party audit** (of circuits, contract, and the UltraHonk/KZG trusted-setup stack) and
the privacy hardening in AUDIT.md/STATUS.md (uniform denominations, a large anonymity set, relayer
diversity). This internal review reduces, but does not remove, that need.

---

## Second independent review round (2026-10-26)
A second, independent reviewer (fresh agent, no shared context) re-audited the HARDENED code to (a) verify
the C1/H2/M3/L4 fixes and (b) hunt for anything new.

**Result: C1, H2, M3, L4 all confirmed CORRECT + COMPLETE. No new Critical/High/Medium exploit.** Notably
verified: "top byte == 0" is sufficient for canonical uniqueness (every accepted value < 2^248 < r, and
N+r/N−r both fail the check); the floor inequalities pin `out = floor(num/den)` uniquely with no over/
underflow mod r (products < 2^206 ≪ r); the pinned NAV gives the spender zero price control; a spent
nullifier cannot expire-then-replay (archived persistent entries can't read as absent); nullifier tags are
consistent across trees; public-input ordering matches the contract's encoding for all four circuits; no
admin backdoor (config immutable post-construction, no root/nullifier setters).

Two defense-in-depth **Low** items it raised, both now FIXED:
- **L-a** — `(fee_bps as u64) <= 10000` truncates the low 64 bits, so it didn't by itself bound the field
  value (safe only because the contract pins `fee_bps`). Fixed: `fee_bps.assert_max_bit_size::<16>()`
  in-circuit, so the cast is exact and soundness no longer relies solely on the contract pinning.
- **L-b** — `__constructor` didn't bound `fee_bps`; a deploy with `fee_bps > 10000` would brick buy/sell.
  Fixed: constructor rejects `fee_bps > 10000` (`#6 WrongFee`); unit test `constructor_rejects_fee_over_cap`.

Remaining informational (not code-exploitable): root-ring staleness/griefing (liveness; victim re-proves),
the 96-bit note cap (unrealistically large), read_nav delegating staleness to the basket (matches the trust
model), and economic backing of minted shares vs. live NAV (a design/collateralization concern, out of
contract-soundness scope). A professional third-party audit is still the gate before real assets.
