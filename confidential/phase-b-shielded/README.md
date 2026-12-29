# Phase B — Unlink deposit from purchase (shielded USDC via SPP)

Goal: break the link between **who deposited USDC** and **who bought the basket**. Observers see a
deposit into a shared pool and, separately, a purchase from some fresh address — but nothing ties the
two. This is the "mixer" effect, done with Nethermind's **Stellar Private Payments (SPP)** shielded pool.

## Primitive
SPP = a privacy pool (notes/UTXO + Groth16 proofs + Merkle commitments + nullifiers). Deposits/withdrawals
amounts are **public** at the pool boundary; the **link** dep→withdraw and in-pool transfers are **private**.
SDK: `stellar-private-payments@alpha` (npm) — prebuilt WASM, **in-browser proving**, pluggable signing
(Freighter adapter built in), bootnode indexer for history. Core loop: `deposit`, `transfer`, `withdraw`.

## Orchestration (see `orchestrate.ts`)
1. User **deposits** USDC into the SPP pool (SDK `deposit`, `ext_amount > 0`, address public).
2. App generates a **fresh ephemeral Stellar keypair** (unlinkable to the user).
3. **Withdraw** from the pool to the fresh address (SDK `withdraw`, `ext_amount < 0`, destination = fresh).
   Optionally first do an in-pool `transfer` to a note owned by the fresh key, to add a hop.
4. Sponsor the fresh address with a little XLM for fees (fee-bump / sponsored reserve, or friendbot on testnet).
5. The fresh address calls `vault.buy` → **basket shares land on the fresh address**, with no on-chain link to the depositor.
6. (Compose with Phase A) deposit those shares into the confidential-shares wrapper to also hide the amount held.

## What it hides / leaks
- Hidden: that **YOU** are the buyer (the pool mixed you with everyone else in the anonymity set), the dep→buy link.
- Public: the deposit amount, the withdrawal amount, the purchase amount + which basket (but tied only to the
  fresh address, not to you). Small anonymity sets allow timing/amount correlation — needs a busy USDC pool.

## Blockers / prerequisites
- **No USDC pool on SPP testnet yet** (only XLM/EURC). We must deploy a USDC pool (needs the SPP pool contract
  + an Association Set Provider config) or petition Nethermind. Until then, prototype on the XLM pool.
- SPP is **unaudited, developer-preview, testnet-only**; mainnet needs a larger trusted-setup ceremony.
- Compliance: configure an **Association Set** (KYC allow-list) so the pool is regulator-acceptable for USDC;
  a **global view key** for an auditor. Freezing a key freezes all its notes.

## Refs
SPP repo https://github.com/NethermindEth/stellar-private-payments · demo https://nethermindeth.github.io/stellar-private-payments
· SDK https://www.npmjs.com/package/stellar-private-payments · blog https://www.nethermind.io/blog/stellar-private-payments-confidential-and-compliant-transfers-on-public-rails

## Real SDK wiring (2026-10-26)
`orchestrate.ts` is now wired to the real `stellar-private-payments` API (installed from npm, latest
0.2.1) and **type-checks clean** (`npx tsc --noEmit`). It uses the public JS facade:
- `Client.new({ rpcUrl, contractConfig, circuitsBaseUrl, circuitLock, proverWorkerUrl, storageWorkerUrl, bootnodeUrl })`
- `client.account({ networkPassphrase, userAddress }, signer)` -> `account.pool({ poolContract })`
- `pool.deposit(amount)` (shield), `pool.transferToKeys(notePk, encPk, amount)` (private unlink),
  `pool.withdraw(amount, recipient)` (unshield to a fresh address).

The unlink is a private pool transfer from the depositor A to a fresh identity B's privacy keys, then B
unshields and buys. `WalletSigner` is an interface (`signMessage`/`signTransaction`/`signAuthEntry`),
so Darwin's existing wallet adapters plug straight in; `buy` is Darwin's normal basket buy run from B.

**Blocker:** `contractConfig.pools` must contain a **USDC pool** (`tokenContractId` = the USDC SAC). The
public SPP testnet deployment ships XLM/EURC pools only, so a USDC pool must be deployed (or requested)
before this runs end to end. Everything else is real and type-verified.

Run `cd confidential/phase-b-shielded && npm install && npx tsc --noEmit` to re-check.
