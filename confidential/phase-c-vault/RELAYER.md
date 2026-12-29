# Relayer / fee abstraction (Phase C, item 3)

For the confidentiality to be real, the account that **pays the transaction fee** for a spend must NOT be
the user — otherwise the on-chain fee-payer links the user to their buy/sell/withdraw.

## Why it works here
`buy`, `sell` and `withdraw` take **no `require_auth`** — authorization is the ZK proof, not a signature.
So any account can submit the transaction: the user proves locally, hands the proof to a relayer, and the
**relayer submits and pays**. Only `deposit` needs the owner's auth (it pulls their public USDC); privacy
comes from the spend side being relayer-submitted and the proof hiding *which* note is spent.

## Demonstrated on testnet (2026-10-26)
- vault `CDDG73JHVZ6AFU5SYBKR6LZMKM5WHLW7A23TKWJPA67DSGB54765PPIE`, relayer
  `GDDG7ZFJKHMPLMPYGBCDUDRY6TBAZIVCQ3QLWM32POL4PAWPHF5XIUIS` (a fresh friendbot account, distinct from the
  note owner).
- The owner (admin) deposited a proven note; the **relayer** then submitted the `buy` (`--source relayer`)
  and paid the fee. The buy's on-chain source is the relayer, not the owner — the spend is unlinked from
  the owner's identity. A `withdraw` works the same way, releasing USDC to a fresh recipient.

## Integration shape
1. Client builds the witness (see `circuits/scripts/note_crypto.py`) and proves in-browser
   (`prover/` — noir_js + bb.js, keccak oracle).
2. Client POSTs `{ call, args, proofHex, publicInputsHex }` to a relayer endpoint.
3. Relayer builds the Soroban invocation, signs with its own key, submits, pays the fee, returns the tx
   hash. It never sees the user's secret and is not the beneficiary.

Relayer side (sketch): build `Contract(vault).call("buy", ...scVals)`, sign with the relayer key, send.
The only inputs are the public proof and call args — no user signature is involved.

## Privacy caveats (still open — see STATUS.md)
- **Deposit amounts are public** and the deposit is owner-signed; linkage/leakage via amounts and timing
  shrinks the real anonymity set. A production system wants uniform denominations and a large pool.
- The relayer sees the proof + recipient; use multiple relayers / a decentralized relay set and avoid a
  single relayer that could correlate requests.
- Fresh recipients need a USDC trustline (classic Stellar) or should be contract accounts.
