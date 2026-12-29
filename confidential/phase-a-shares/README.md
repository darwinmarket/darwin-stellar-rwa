# Phase A — Confidential DXSTK shares

Goal: hide **how many basket shares you hold** and **transfers between holders**. The buy itself stays
public (that's phase B/C); here we make the *position* confidential. Easiest phase, and it builds our
muscle on Noir circuits + the spending/viewing-key account model used everywhere after.

Built on **OpenZeppelin `stellar-contracts` v0.8.0 `packages/confidential`** (audited contracts/circuits;
ZK verification is still "in progress" upstream, so treat on-chain privacy as a preview).

## Components to deploy (from `examples/confidential/`)

| Contract | Role |
| --- | --- |
| `verifier` | UltraHonk on-chain proof verifier (one verification key per operation) |
| `auditor` | holds auditor public keys; gets per-op ciphertexts (compliance view) |
| `compliant-token` | the **confidential wrapper**: holds a SEP-41 token (here a basket's **share token**), manages encrypted balances |
| `allowlist-policy` *(optional)* | KYC allow/deny identity registry |
| `factory` *(optional)* | deploys token+policy pairs |

Circuits live in `packages/confidential/circuits/` (Noir): `register`, `withdraw`, `transfer`,
`spender_transfer`, `set_spender`, `clawback`, plus gadgets (`commit`, `ecdh`, `assert_on_curve`).
Compiled to UltraHonk → one verification key per circuit → registered in the `verifier`.

## Account model (OZ)

- Wallet derives from one master secret: **spending key** (authorizes), **viewing key** (reads,
  can't spend), public viewing key, delegation viewing keys.
- Two **Pedersen-commitment** balances per account: a **spendable** balance (only owner changes) and
  a **receiving** balance (incoming deposits/transfers land here). Received funds must be **merged**
  (point addition, no proof) before they can be spent.
- Transfer amounts are **ECDH-encrypted** to the recipient's public viewing key; the event carries
  the ephemeral pubkey + salt + ciphertexts so recipient *and auditor* can recover values.

## End-to-end flow

1. **Register** — wallet generates keys + a proof they're correctly derived; contract stores pubkeys
   + immutable `auditor_id`. Balances start at 0.
2. **Deposit** — deposit a public amount of DXSTK shares into your confidential account; contract pulls
   the shares in (SAC `transfer`) and homomorphically adds to your *receiving* balance.
3. **Merge** — fold receiving → spendable.
4. **Confidential transfer** — prove sufficiency + new commitments + encryption + range; contract
   swaps your spendable commitment and adds to the recipient's receiving balance. **Amount hidden.**
5. **Withdraw** — prove sufficiency; contract releases public DXSTK shares back. Withdrawn amount public.

## Darwin integration

- **v1 (opt-in):** after `vault.buy` mints DXSTK shares to you, a one-click "Make private" deposits
  those shares into your confidential account. Your on-chain DXSTK balance then reads 0 (held in the
  wrapper, encrypted). Selling = withdraw then `vault.sell`.
- **v2:** have the vault mint shares **directly** into the confidential wrapper (needs a wrapper mint
  entrypoint callable by the vault) — removes the intermediate public balance.
- Client lib (`web/src/lib/confidential/`): key derivation, proving (Noir/UltraHonk WASM), event
  indexing → decrypt commitments → show the private balance. A durable event archive is required to
  recover openings from seed (RPC history is bounded).

## Compliance

Register each account with Darwin's `auditor_id`. The auditor view key lets a regulator read amounts
(not spend). `allowlist-policy` can gate to KYC'd accounts. Freeze cascades from the SAC.

## Deploy plan (scripts in `./scripts/`)

1. `nargo compile` the circuits → bytecode; generate a verification key per circuit (UltraHonk).
2. Build + deploy `verifier`, register the VKs.
3. Deploy `auditor`.
4. Deploy `compliant-token` with the underlying = **the DXSTK share token** (`CDIJ2SGAZUIKNNMPLNY6MCLECKNJQAI54FDT52FLLML2UNQUTHYJAHBH`), auditor = the auditor contract.
5. (optional) deploy `allowlist-policy`, wire it.
6. Smoke test: register → deposit shares → transfer → withdraw, confirming balances stay hidden.

Status: **testnet prototype only**. Upstream ZK verification is a preview — do not use with real value.

## DEPLOYED LIVE ON TESTNET (redeployed 2026-12-29)
The full Phase-A confidential stack is deployed by `scripts/deploy-confidential.mjs`, wrapping the Big Tech (DXSTK) shares (see `deployed.testnet.json`):

| Contract | Address |
| --- | --- |
| verifier (+ 6 UltraHonk VKs) | `CBP5A27O4STGS5GFDCU66MZMMUJBPR5Y2GMU7WV3WYKQVJ62UKY45WYX` |
| auditor (auditor_id 1, Grumpkin key on-curve) | `CDK7O2KWWDT5SLDIXFOV7EVYCAGN7VBE4PMG4YOLM4SMK6TQTKSDLAQX` |
| **confidential DXSTK** (underlying = DXSTK shares) | `CBSUH42MYJEK5T4727GMHZUPBDVXUWTWQ7TOCTF3VD7LO7ZCPOZ2M4FT` |

Registering a confidential account and proving a transfer needs the client proving library (next step).
The on-chain infrastructure -- verifier, verification keys, auditor, confidential wrapper -- is live.

CLI notes for the deploy (stellar-cli 28.1): enum args take the numeric discriminant (`--circuit_type 0`);
role-gated entrypoints need an explicit `--operator <G-addr>`; struct args take JSON (`--compliance '{...}'`);
`BytesN<64>`/`Bytes` take hex. The auditor Grumpkin pubkey comes from `../tools/grumpkin-keygen/keygen.sh`.
