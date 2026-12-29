# Phase C - Darwin Shielded Vault (the end-to-end confidential vault)

The unique piece: a vault where you **deposit USDC as a note**, **buy a basket by spending that note**
for a **confidential share note**, and **redeem** later -- all via zero-knowledge proofs. An observer
never learns who deposited, how much, which basket, or the deposit->buy->holder link. A regulator can,
via a global view key (compliance).

This is R&D built on the native ZK base (Protocol 25 X-Ray / 26 Yardstick: BN254, Poseidon2) + the
Nethermind **UltraHonk** on-chain verifier. Testnet only; do not use with real value.

## Model (notes / UTXO, like SPP + confidential tokens combined)
- A **note** = (secret, amount, blinding). Its **commitment** = `pedersen_hash([secret, amount, blinding])`
  lives as a leaf in a Merkle tree. Two trees: a USDC-note tree and a share-note tree.
- Spending a note publishes a **nullifier** = `pedersen_hash([secret, leaf_index])` (double-spend guard),
  never revealing which leaf.
- Proofs are generated **in the browser**; only the proof + public inputs hit the chain.

## Circuits (Noir, `circuits/`)
- **`buy/`** (built, 181 ACIR opcodes): spend a USDC note -> mint a share note at the public NAV.
  Public inputs: `root, nullifier, share_commitment, nav, fee_bps`. Proves: USDC note in tree, nullifier
  derived, `shares_out * nav * 10000 == amount_usdc * (10000 - fee_bps)`, new share commitment well-formed.
- **`deposit/`** (same pattern, TODO): bind a public USDC amount to a fresh note commitment the depositor adds.
- **`sell/`** (TODO): spend a share note -> USDC note at NAV (mirror of buy).
- **`withdraw/`** (TODO): spend a USDC note -> public USDC out to a chosen address.
Each circuit -> UltraHonk verification key -> registered in the vault's verifier.

## On-chain contract (`contracts/shielded-vault/`, skeleton)
Soroban contract that:
1. Holds the two Merkle roots (a small ring of recent roots) + the nullifier set + accepts new commitments.
2. `deposit(from, amount, commitment, proof)`: `usdc.transfer(from, self, amount)`, verify the deposit
   proof binds `amount` to `commitment`, append `commitment` to the USDC tree, advance the root.
3. `buy(proof, root, nullifier, share_commitment, nav, fee_bps)`: check `root` is a known recent root and
   `nav` matches the oracle (within staleness/band) and `fee_bps` is the configured fee; verify the proof
   via the **UltraHonk verifier**; require `nullifier` unused, mark it used; append `share_commitment` to
   the share tree. No address, amount or basket-holder is revealed.
4. `sell` / `withdraw`: mirror, releasing USDC via the SAC to a chosen (possibly fresh) address.

Public inputs are a positional concat of 32-byte big-endian BN254 field elements in the circuit's order,
routed through canonicality checks (same rule as OZ confidential: byte-uniqueness is a security boundary).

## Compliance
A **global view key** (held by a regulator / in a TEE) can decrypt note values for monitoring. Deposits
can be gated by an **Association Set** (KYC). Withdrawals to the public ledger are visible amounts.

## Why this is the endgame
Phase A hides holdings; Phase B breaks the link via an external pool. Phase C makes Darwin itself the
shielded venue: one contract, confidential deposit -> NAV-priced private shares -> private redeem, with
compliance baked in. Nothing comparable exists for on-chain basket/index products on Stellar.

## Status / next
- `buy` circuit compiles + tests. Next: `deposit`/`sell`/`withdraw` circuits, generate VKs (bb 0.87),
  flesh out the Soroban contract (Merkle append + nullifier storage + UltraHonk call + oracle band check),
  and a client (note management, in-browser proving, tree sync). Mainnet waits on upstream ZK + audits.

## ZK pipeline validated (2026-10-26)
With the **exact production toolchain** (nargo 1.0.0-beta.9 + **bb 0.87.0**, the bb version the on-chain
UltraHonk verifier accepts):
- All 4 circuits compile (`buy` 181, `sell` 183, `withdraw` 175, `deposit` 8 ACIR opcodes).
- Deployable UltraHonk **verification keys generated** for every circuit (`vks/*.vk`, 1764 bytes each) --
  these are what the shielded-vault's verifier contract registers (same shape as OZ's `vks/*.vk.bin`).
- Full **prove -> verify succeeds** end-to-end on the commitment statement (`scripts/prove-verify-smoke.sh`:
  compile -> execute -> `bb prove` -> `bb verify` = "Proof verified successfully").

So the cryptographic core is real and runnable today. Remaining: a witness/prover for the full Merkle
circuits (build a consistent tree + openings), the Soroban contract body (Merkle append, nullifier
storage, verifier call, oracle band), and the in-browser client. Mainnet waits on upstream audits.

## The real shielded-BUY circuit proves end-to-end (2026-10-26)
`scripts/prove-buy-smoke.sh` builds a consistent witness and runs the **actual `buy` circuit** through
`nargo execute` ("Circuit witness successfully solved") then `bb prove` -> `bb verify`
("Proof verified successfully"). So Darwin's confidential buy -- Merkle membership of the USDC note +
nullifier + NAV value-conservation + share commitment -- is a working zero-knowledge statement today,
on the exact toolchain the on-chain UltraHonk verifier accepts.

## ShieldedVault deployed (shell) on testnet (2026-10-26)
Compiles (4 exported fns) and deployed: `CD2XLUEUSJ4565XJUPX3AZ7VAI7L5XRQ5KKFDAN43OHH62K5GAJUXJ7Z` (see `deployed.testnet.json`). `deposit`/`buy`
storage + nullifier set + USDC transfer are live; the ZK verify and on-chain incremental Merkle are
stubbed (documented TODO) and the `verifier` is a placeholder until a Darwin-circuit UltraHonk verifier
(registering `../vks/*.vk`) is deployed.
