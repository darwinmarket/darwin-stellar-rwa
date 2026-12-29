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
