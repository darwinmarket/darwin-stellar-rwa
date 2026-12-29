# Phase A — implementation reference (OZ confidential token, v0.8.0)

## Contracts (constructors, from examples/confidential)
- **verifier** `__constructor(admin, manager)` · `register_verification_key(circuit_type: CircuitType, verification_key: Bytes)` (manager).
  `CircuitType`: Register=0, Withdraw=1, Transfer=2, SpenderTransfer=3, SetSpender=4, Clawback=100.
- **auditor** `__constructor(admin, manager)` · `register_key(auditor_id: u32, point: BytesN<64>, operator)`.
- **compliant-token** `__constructor(admin, underlying_asset, verifier, auditor, compliance: ComplianceConfig{policy: Option<Address>, sac_passthrough: bool})`.

## ConfidentialToken entry points (src/lib.rs, errors 3500–3510)
`register(account, auditor_id, data)` · `deposit(from, to, amount)` *(proofless)* · `merge(account)` *(proofless)*
· `withdraw(from, to, amount, data)` · `confidential_transfer(from, to, data)` · `confidential_transfer_from(...)`
· `set_spender(...)` · `revoke_spender(account, spender)` *(proofless)* · `confidential_balance(account) -> ConfidentialAccount`.

`data: Bytes` carries the proof + ciphertexts; the contract forwards the proof to the verifier. Balances are
two Pedersen commitments on Grumpkin (spendable + receiving); received funds must be `merge`d before spending.

## Deposit math (no proof)
`token.transfer(from, self, a)` (a public i128, a ≥ 0) → `C_dep = a·G` → `C_receive += C_dep`. `to` must be registered.

## Canonical encoding (security boundary)
Public inputs = positional concat of 32-byte big-endian Bn254Fr; Grumpkin points = two limbs (x then y). The
client must match each operation's table in OZ `docs/protocol/operations/*.md` exactly, routed through
`append_field`/`append_point` (canonicality guards), or stored state/events lose byte-uniqueness.

## Darwin flow
1. `vault.buy` mints DXBC shares to the user (public).
2. One-click **"Make private"**: `register` (first time) → `deposit(user, user, shares)` into confidential-DXBC → `merge`.
   The user's plain DXBC balance reads 0; the position lives as encrypted commitments.
3. Confidential transfers between holders hide the amount. Selling = `withdraw` → `vault.sell`.
4. v2: let the vault mint directly into the wrapper (needs a wrapper mint entrypoint for the vault) to drop the public step.

## Compliance
Register with Darwin's `auditor_id`; the auditor viewing key reads amounts (not spend). `compliance.policy`
can point to an allowlist-policy (KYC gate). Freeze cascades from the SAC. `sac_passthrough: true` keeps SAC controls.

## Client lib (web/src/lib/confidential — to build)
Key derivation (spending/viewing from a master secret, ideally unlocked by the Nido passkey), proving
(Noir circuits compiled by nargo beta.11 + bb 0.87 → WASM prover in-browser), event indexing → decrypt
commitments → render the private balance. A durable event archive is needed to recover openings from seed.

## Status
Testnet prototype. Upstream ZK verification is a preview; don't use with real value.
