# Phase C — on-chain proof verification (testnet, 2026-10-26)

> **Current deployment: 2026-12-29.** Every contract was redeployed that day. The first section below is
> the live one; the sections dated 2026-10-26 are the history of earlier deployments and keep the addresses
> they were run against.

## Full redeploy, all six vaults end to end (2026-12-29)
`scripts/deploy-confidential.mjs` deployed one verifier (`CBBS5Q6PUO6FEBCEWSBT6A4WIIC6A4XRCTT345LM7HOFJDPCZ7I5INFF`, four VKs read back
from the chain and compared byte for byte) and one shielded vault per basket. Each vault then ran the full
deposit -> buy -> sell -> withdraw cycle with real UltraHonk proofs, spends submitted by the relayer
(`web/scripts/e2e-confidential.mjs <SYMBOL>`, fee 30 bps, denominations off):

| Basket | Shielded vault | Transactions |
| --- | --- | --- |
| DXSTK | `CAGOLNA26WMWAO2H4Q4UU7IFKGHT5M42ZNUQWD2LLVQ2JW4EZCV736SM` | [deposit](https://stellar.expert/explorer/testnet/tx/3cf18332d8a88cb0b9bdf58d7d67e90505f202b8a17df9058bda55d08ccef5dd) · [buy](https://stellar.expert/explorer/testnet/tx/6a8731c3402d7205cf78d83002e9c0e2af341ae95fa699c3ca041f7a903d4bd8) · [sell](https://stellar.expert/explorer/testnet/tx/9a3aff06a432d290bb5cfdeb96d429c27ba4fec18e037782c23496bd47d36830) · [withdraw](https://stellar.expert/explorer/testnet/tx/52dcffe0df637ba95f28f47aee784eb9930126d0fb4239b2516d2f96a43e934d) |
| DXSE | `CCJNPTVRBJZ4LLCKKJSYS6ULXFB7HFSOBWZ4L5QAISGMCRX4F6MP4ZUC` | [deposit](https://stellar.expert/explorer/testnet/tx/570b41be3a6daaa27a8c2dfc35396bf71c50cbea84e466c92ae158e5f6c63c73) · [buy](https://stellar.expert/explorer/testnet/tx/52caf70478783ff5acd7a3dd5b1ac346c24576dba655497a2f8e14aba3a8be61) · [sell](https://stellar.expert/explorer/testnet/tx/d5bb2d52ac07ba820e1d8bf952286b206216bca64408d9572375cb1f25297299) · [withdraw](https://stellar.expert/explorer/testnet/tx/4938a7671ea9e277f7360719926108befda18374ca3b7d8da7e5a989a658e31b) |
| DXTB | `CD5EZ6NNQM3J4WAHFAFPU7BIHZKZ5FVO3LVXBUXR4SH37WO6SDL6FLWU` | [deposit](https://stellar.expert/explorer/testnet/tx/b759f2a1116ce687c9846d8b7a77ec1c9ea05fddf2de54157eba4d6a6a2d6ae8) · [buy](https://stellar.expert/explorer/testnet/tx/9ea679c77875d1f5ad5cc5972ec1f1b36a9a1b68ad78f567bf535b5609c00b23) · [sell](https://stellar.expert/explorer/testnet/tx/01f513d6a8046d7ed543633da3bd165e60c12188eba4dc767dd477c50f5fc74b) · [withdraw](https://stellar.expert/explorer/testnet/tx/b50520f555db05d252185ed2a9526575eadc7aa6e44289418d7fdd43e84bef58) |
| DXPC | `CAXWYIGUX32VFSMNU5GQX7BCEQX3DQZCBJRLYTHO7VMZG36QFRH4YVGZ` | [deposit](https://stellar.expert/explorer/testnet/tx/3452a0726d5fb918ce6171d608d8e3a7932e3c36ea3c3604ce51ad82493710f4) · [buy](https://stellar.expert/explorer/testnet/tx/387db1c55ef7b47adaa1cfb046a65d218a69faa03b8bd2bbfebeadb34e2d43e2) · [sell](https://stellar.expert/explorer/testnet/tx/8684e817b2a40a7597a58839bda8b009a51fbc0d656050a1c8a30f4f1770fe96) · [withdraw](https://stellar.expert/explorer/testnet/tx/170a88c295d26fb2cdca14cefbb918111a1d7a880c6448436b356c3f105a997e) |
| DXCB | `CC7CQRMQMUYEFMFPYSCPEWU2WZ7HJ4CLJD2TKQ4P3P3JUQWMGDRVDLJX` | [deposit](https://stellar.expert/explorer/testnet/tx/beb1b3321498bf75d5a2010a23f2cc48a7831190a4fb1d373f8dd24da8f70254) · [buy](https://stellar.expert/explorer/testnet/tx/e33ccd6df7480c78659bdefd1989ba56b831e67c9e4e32a1e1a71cd2a5751769) · [sell](https://stellar.expert/explorer/testnet/tx/a557fbcbdef8025a3064db6d01c9e09b0f71dc3fcc3e1799ce6e38764cf979e2) · [withdraw](https://stellar.expert/explorer/testnet/tx/067300f48078c13791350ba3910a6b411a5820ec8d3425017cd4850d3fc8939c) |
| DXAW | `CCFJJX74R7MPDSCLUC575PBIAUICUUQZMRUUIOFSQPIHUKVYLW2F3UAJ` | [deposit](https://stellar.expert/explorer/testnet/tx/9d2037268130f6b66297426e02424ad43b56cb0577c31a2e52728c4c3408d7bf) · [buy](https://stellar.expert/explorer/testnet/tx/959384688cb7f404c43e51330598680f23387a959ff99333bf6c5cd0ced45a1f) · [sell](https://stellar.expert/explorer/testnet/tx/af7607de18e29035247be5303fff6372bdca03fc2faf76c04e71cd2d56168748) · [withdraw](https://stellar.expert/explorer/testnet/tx/87c03da580d110cf79cd22d97653ea582e3a1d89c7145dfaf500495523ca08fd) |

The rejection cases (replay, bad proof, non-canonical input, bad denomination) were not replayed on chain for
this deployment: they are covered by the 15 contract tests and by the 2026-10-26 runs below.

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
