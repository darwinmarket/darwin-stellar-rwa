# Phase C — on-chain proof verification (testnet, 2026-10-26)

The Darwin shielded-BUY proof **verifies on-chain** against a live UltraHonk verifier on Stellar testnet.
This proves the full zero-knowledge pipeline end to end, not just locally:

```
Noir circuit (Merkle membership + nullifier + NAV value-conservation + share commitment)
  -> bb prove  --scheme ultra_honk --oracle_hash keccak   (14592-byte proof, 160-byte public inputs)
  -> Soroban UltraHonk verifier (OpenZeppelin confidential_verifier_example, VK registered on-chain)
  -> verify_proof(circuit_type=0, public_inputs, proof)  ==>  true
```

- **Darwin verifier (testnet):** `CB3VDOAPORTOWFPSKKIM7VB36HYSKQGXK6BCXXQM7KX4PFEICYOK7XBW`
- buy VK registered under `circuit_type 0` (keccak, 1760 bytes); `verify_proof` returned **`true`**.

## The gotcha that mattered
On-chain UltraHonk verifiers recompute the Fiat–Shamir transcript with **keccak**, while bb's default
oracle hash is poseidon2 (for recursion). A default proof/VK verifies with `bb verify` locally but the
Soroban verifier returns `false`. Both `write_vk` and `prove` must pass `--oracle_hash keccak`
(and `--output_format bytes_and_fields`, which yields the 1760-byte VK the verifier accepts directly --
no byte-stripping). `scripts/gen-vks.sh`, `scripts/prove-buy-smoke.sh` and `scripts/verify-onchain.sh`
all use these flags now.

## Reproduce
```
cd confidential/phase-c-vault/circuits
BB=~/.bb/bb scripts/prove-buy-smoke.sh                 # local prove+verify (keccak)
OZ_VERIFIER_WASM=<oz>/target/wasm32v1-none/release/confidential_verifier_example.wasm \
  scripts/verify-onchain.sh                            # deploy verifier, register VK, verify on-chain
```

## Full shielded-BUY flow, end to end on-chain (2026-10-26)
The ShieldedVault now calls the verifier for real (no stub). Demonstrated live on testnet:
- **vault** `CCVYEHTDZ724QWXEWSNU46WJZSQI7V2C5Q7ZYSUEOH5W5JO7HX7VBAYH` (fee_bps=0), **vault verifier** `CCH4EAOWQBLK45PHZL2LGUQ2ILEM4ECATY3SLI254UF7FN3QPWV2PODA` (VKs: deposit@0, withdraw@1, buy@2, sell@3).
1. `deposit` locked 1 unit USDC (transfer admin->vault) and registered the proof's root -> **Deposited** event.
2. `buy` spent the USDC note and minted a share note; the vault encoded the 5 public inputs and the
   UltraHonk verifier **verified the ZK proof on-chain** (else it would return `BadProof`=#4) -> **Bought** event.
3. replaying the same `buy` was rejected with `Error(Contract, #3)` = **NullifierUsed** -> double-spend protection works.

### All four operations demonstrated on-chain
Every vault operation was then exercised live on testnet (vault `CCVYEHTDZ724QWXEWSNU46WJZSQI7V2C5Q7ZYSUEOH5W5JO7HX7VBAYH`, verifier `CCH4EAOWQBLK45PHZL2LGUQ2ILEM4ECATY3SLI254UF7FN3QPWV2PODA`), each verifying a
real keccak UltraHonk proof on-chain:
- **deposit** -> `Deposited` (locks public USDC into a note).
- **buy** -> `Bought` (spend USDC note -> share note; proof verified on-chain; replay rejected with #3).
- **sell** -> `Sold` (spend share note -> USDC note; the share-root was seeded by a prior `buy`).
- **withdraw** -> `Withdrawn` + USDC `transfer` out of the vault (spend USDC note -> public payout; vault
  balance went 2 -> 1).

Witness recipe (all notes at index 0 of a zero tree, nav=1, fee_bps=0): a USDC/share note is
`hash3(secret, amount, blinding)`, its nullifier `hash2(secret, 0)`, an output note
`hash3(secret_out, out_val, blinding_out)`; `sell`/`buy` conserve value as `out*10000 == in*(10000-fee)`.

Remaining TODO: an on-chain incremental Merkle (replace the recent-roots ring so a submitted root is
provably the contract's own), an oracle NAV band, and the canonical Address<->Field binding for `withdraw`.

## Trustless on-chain Merkle + NAV band + recipient binding + browser prover (2026-10-26)
The four remaining Phase-C gaps are now closed and validated live on testnet.
- vault `CCFBKJDWUI43HEF322VWDMBGERJUA2IC7HLYPFYIAEC4CKFWMDAEZ6OC`, verifier `CAXAKK5F3DZYMSXKEDOX6634O6G3XOZ6T7FMVXQ3FDVEFNNZPOBKSVLC` (keccak VKs: deposit@0, withdraw@1, buy@2, sell@3). Circuits now hash
  with **keccak256 truncated to 248 bits** (depth 8) -- the same hash the contract computes on-chain, so
  there is no field-reduction mismatch (validated: Noir keccak == standard Keccak-256 == Soroban keccak256).

1. **On-chain incremental Merkle (trustless).** The contract owns two incremental Merkle trees (USDC,
   SHARE); `deposit`/`buy`/`sell` append their commitment and the contract computes the new root. The
   empty-tree root and every appended root matched the client's `note_crypto.py` exactly; `buy` spent a
   note against **the contract's own root** (not a submitted one) and the share note was appended
   (`next_index(Share)` -> 1). The old trusted root-ring is gone.
2. **NAV oracle band.** `buy`/`sell` read the Reflector oracle (`price(nav_ref=USDC)` = 1e14) and reject a
   `nav` outside `nav_band_bps` (500). An off-band `nav=1` was rejected with `Error(Contract, #5)` = OffNav.
3. **Address<->Field binding.** `withdraw` derives the recipient public input on-chain from `to`
   (keccak-trunc of its ScVal XDR). A withdraw to the admin succeeded -- the on-chain encoding matched the
   proof's recipient -- releasing 1 USDC; a proof made for one recipient cannot be redirected to another.
4. **In-browser prover.** `prover/` proves the circuits with noir_js + bb.js (keccak oracle); a proof it
   produced in node verified on-chain against the deployed verifier (see prover/README.md).

Reproduce the witness/root math with `circuits/scripts/note_crypto.py` (keccak-truncated hash2/hash3,
zero-subtree roots, Merkle path, and the Address encoding).

## Hardening + full end-to-end (2026-10-26)
Final build (depth 20, proven deposit, 96-bit range checks, 14-dec→7-dec price scale, real basket NAV band
+ oracle staleness, Address↔Field binding, change notes, relayer). vault `CA5OW5YLYD6KU75MSC74XZT7CPNZMWUL32YFIKJZEMX6NMBUMRP6MONK`, verifier `CCSOVOL7NXVT7YLAXGDSRI2WSCQLVR56HLPQ57CNHLRGHLI3DAYGEXGI`.

The whole confidential flow was chained live on testnet, in one run:
1. **deposit** (proven amount↔commitment) → `Deposited`; the on-chain Merkle root **matched** the client's
   computed root (trustless tree).
2. **buy** submitted by a **relayer** (fee abstraction — no owner auth), nav inside the live basket NAV
   band → `Bought`, share note appended.
3. **sell** the share note → USDC note → `Sold`.
4. **withdraw (partial)** → released 400000 to the recipient (bound on-chain), re-committed the 600000
   remainder as a **change note** → vault USDC 1000000→600000, USDC tree next_index 1→3.
5-7. **negatives** all correctly rejected: replay nullifier → `#3 NullifierUsed`; off-band nav →
   `#5 OffNav`; mint-from-nothing (claim amount=1 for a 1000000 note) → `#4 BadProof`.

Tests: `cargo test` = 10 contract tests (incl. staleness: buy reverts when `basket.nav()` rejects a stale
price), `nargo test` = 7 circuit tests. All green. A third-party audit is still required before any
real-asset use (see AUDIT.md) — this is testnet R&D.

## Hardened build — full end-to-end (2026-10-26)
After the independent review (INTERNAL-REVIEW.md), the hardened vault `CBGUTCQ6JTYJRIV3K36232AZE6UFKGTR7KRGHV5QLJSI6CKJUBNRXUEO` (verifier `CCORSDJ2A2BUKT2JKC6ROXDA2CTYSZ3Z445SLV54LI5SK2IG7AA4QH4N`, fixed-NAV
test basket `CBISREHDKW6L6CQOUBRC7FQZFXGPHZNNDYIMAMABI4KMMIYGBZCIJILM`) was chained live on testnet with REAL hardened proofs (floor conservation +
domain-tagged nullifiers):
- deposit (proven) → `Deposited`, on-chain root **matched** the client root;
- **buy submitted by a relayer with NAV PINNED on-chain** (no caller `nav`) → `Bought`;
- sell → `Sold`; withdraw (partial) → `Withdrawn`, vault 1000000→600000, change note appended (idx 1→3).
- negatives: replay → `#3`; **non-canonical nullifier → `#8 NonCanonical`** (the C1 fix, live);
  mint-from-nothing → `#4`.

This confirms the two audit-critical fixes (C1 canonicality, H2 pinned NAV) on-chain. A third-party audit
is still required before real assets (AUDIT.md).

## Final hardened build (post 2nd review: L-a/L-b) — e2e on-chain (2026-10-26)
After the second review's defense-in-depth fixes (L-a in-circuit fee bound, L-b constructor fee check) and
regenerating the VKs, the full chain was re-validated live on `CBHIYLMLK5EFXZ4HPGAPWQZLY6DXACIIG4ERLLIUA554KWWVZXB4JUCR` (verifier `CB63E6KJN4WH7HWXEJFUS3IANZNEC4HQ3KWGQJ35GRA5HMDYYMU6QJDD`, fixed-NAV
fixture `CDNSB7XYFABJEGV5GEHNYTBLQML3KFY2CIS6FW6UVNCPFA7X6I2TCLV4`): deposit(proven, root MATCH) -> buy(relayer, NAV pinned) -> sell -> withdraw(partial +
change, 1000000->600000, idx 3); negatives replay -> `#3`, non-canonical nullifier -> `#8`,
mint-from-nothing -> `#4`. All as expected. (A transient testnet-RPC hiccup had left some VKs
unregistered on the first attempt; re-registering fixed it — not a code issue.)

## Boundary denominations — privacy hardening, on-chain (2026-10-26)
The only cleartext on-chain amounts (`deposit.amount`, `withdraw.amount_out`) are now restricted to a
configured denomination set, so public values are uniform and cannot re-link a deposit to a withdrawal by
value. This is a contract-side check only — circuits and VKs are UNCHANGED (the amounts were already
in-circuit public inputs), so the existing verifier `CB63E6KJN4WH7HWXEJFUS3IANZNEC4HQ3KWGQJ35GRA5HMDYYMU6QJDD`
is reused as-is. A denominated instance was deployed and the new behavior validated live:
- vault `CACVXEAR2A5GYU3LUOHS3M2BJ5BKKMDWXHKGR6AOR56X4H7CHLWKXKEP`, `denoms = [100000, 400000, 1000000]`,
  basket `CDNSB7XYFABJEGV5GEHNYTBLQML3KFY2CIS6FW6UVNCPFA7X6I2TCLV4`.
- `config()` returns `denoms:["100000","400000","1000000"]` — the `Vec<i128>` deserializes + round-trips on-chain.
- deposit `amount=999` (not a denom) → **`#9 BadDenom`** (short-circuits before the proof).
- withdraw `amount_out=123456` (not a denom) → **`#9 BadDenom`** (before the root/proof checks).
- POSITIVE control: deposit `amount=1000000` (a valid denom) with a deliberately bad proof → **`#4 BadProof`**,
  i.e. it passed the denom gate and the real UltraHonk verifier cleanly returned false (no host panic) —
  valid denominations flow through to proof verification exactly as intended.

Then the FULL proven chain was replayed on the denominated vault (the hardened deposit proof binds amount
1000000 and has no tree-state dependency; buy/sell/withdraw proofs are membership proofs against the
deterministic roots the same leaves reproduce), confirming the denomination gate composes with real proofs:
- deposit `amount=1000000` (valid denom) with the REAL proof → `Deposited`, USDC root = `00b37b3a...e659`
  = **R1**, matching the client-computed root; `next_index` 0→1.
- buy (relayer, NAV pinned from the fixed basket = 1e7) → `Bought`; Share root = `000a43bc...6736`.
- sell → `Sold`; USDC root = `0043f819...5ada`.
- withdraw partial `amount_out=400000` (valid denom) + change note → `Withdrawn` to the bound recipient;
  USDC `next_index` = 3 (deposit, sell-output, change).
- negatives on this instance: withdraw replay → `#3 NullifierUsed`; (deposit/withdraw non-denom → `#9` above).

The residual privacy work is operational, not a contract bug: a large anonymity set per denomination,
relayer diversity (so the fee-payer doesn't re-link), and timing decorrelation. Production MUST configure a
denomination set (an empty set disables the check). A third-party audit is still required before real assets.
