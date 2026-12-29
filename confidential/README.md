# Darwin — Confidential flow (privacy on Stellar)

Make Darwin's deposit → basket-share flow confidential: you deposit USDC, shares arrive privately,
and an observer can't tell who deposited, how much, or which basket they bought — while a regulator
can still audit (privacy, not anonymity, because USDC is a regulated asset).

This is an R&D track. Everything the Stellar ecosystem offers for privacy is **testnet / developer
preview** today (late 2026): the ZK crypto base shipped in **Protocol 25 "X-Ray"** (CAP-59 BLS12-381,
CAP-74 BN254, CAP-75 Poseidon2) and **Protocol 26 "Yardstick"**, but the higher-level products are
previews. We prototype on testnet now and are ready when they reach mainnet.

## The two primitives (neither hides everything alone; combined they do)

| Primitive | Hides | Stays public | Status |
| --- | --- | --- | --- |
| **Confidential Tokens** (OpenZeppelin `stellar-contracts` v0.8.0, `packages/confidential`) | balances + transfer amounts | **addresses**, deposit/withdraw amounts | testnet; contracts+circuits audited, **ZK verification still "in progress"** |
| **Stellar Private Payments (SPP)** (Nethermind shielded pool) | **the deposit→withdraw link, who↔who, in-pool amount** | pool entry/exit amounts + addresses | testnet, **unaudited**, no USDC pool yet (XLM/EURC) |

- Confidential Tokens = a Soroban **wrapper**: deposit a SEP-41 token (USDC via its SAC) → balances
  become **Pedersen commitments**, transfers are ECDH-encrypted, proven in **Noir**, verified by
  Nethermind's **UltraHonk** verifier. Keys: spending key + viewing key. Built-in **auditor view
  key**, **selective disclosure**, freeze, allow/block-list policy.
- SPP = **notes/UTXO** model: deposit → commitment in a Merkle tree; spend = nullifier + new note +
  **Groth16** proof; nothing links the two ends. Proving runs **in the browser**. Compliance via
  **Association Sets** (KYC allow/deny per key), **global view keys**, **selective disclosure**.

## Three phases (this directory)

1. **`phase-a-shares/`** — Confidential basket shares. Wrap the share token with the OZ confidential
   wrapper so holdings and transfers are hidden. Easiest; builds our Noir + spending/viewing-key muscle.
2. **`phase-b-shielded/`** — Unlink deposit from purchase. Deposit USDC into an SPP pool, withdraw to a
   fresh unlinkable address, buy the basket from there. Breaks depositor↔buyer.
3. **`phase-c-vault/`** — Darwin **Shielded Vault**: custom Noir circuits for deposit/buy/sell/withdraw
   with confidential share notes + NAV-bound proofs, verified on-chain by UltraHonk. End-to-end
   confidential; this is where Darwin becomes unique.

## What each phase hides

| | hides WHO | hides AMOUNT | hides WHICH basket | breaks deposit→buy link | effort |
| --- | --- | --- | --- | --- | --- |
| A | no | yes (holdings) | no | no | weeks |
| B | yes | partial (exit public) | partial (unlinked) | yes | medium |
| C | yes | yes | yes | yes | research |

## Compliance (non-negotiable for USDC)

A pure anonymous mixer on a regulated stablecoin is a non-starter. Both designs are **privacy +
compliant**: auditor **view keys** (a regulator/Circle can read amounts, not spend), **selective
disclosure** (prove one transaction to one party), **Association Sets / KYC-gating**, SAC-level
**freeze**. Darwin's pitch: *private for the user, auditable for the regulator.*

## References

- Confidential Tokens: https://stellar.org/blog/developers/developer-preview-confidential-tokens-on-stellar
  · contracts https://github.com/OpenZeppelin/stellar-contracts (v0.8.0, `packages/confidential`)
  · docs https://docs.openzeppelin.com/stellar-contracts/tokens/confidential
  · demo https://github.com/brozorec/stellar-confidential-token-demo
- UltraHonk verifier (Soroban): https://github.com/NethermindEth/rs-soroban-ultrahonk
- Stellar Private Payments: https://github.com/NethermindEth/stellar-private-payments
  · SDK `stellar-private-payments@alpha` (npm) · blog https://www.nethermind.io/blog/stellar-private-payments-confidential-and-compliant-transfers-on-public-rails
- Privacy on Stellar (docs): https://developers.stellar.org/docs/build/apps/privacy · ZK: /docs/build/apps/zk
- Protocol 25 X-Ray: https://stellar.org/blog/announcing-stellar-x-ray-protocol-25
- Confidential Token Association: https://www.confidentialtoken.org

## Toolchain (confirmed available)

rustc 1.99, cargo, stellar-cli 28.1, **nargo (Noir) 1.0.0-beta.9**, node 22. Full ZK + Soroban build chain.
