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

## Relayer diversity / rotation (item 3, operational)

A single relayer defeats the point: it sees every `{proof, call, recipient}` it submits and is the on-chain
source of every spend it pays for, so it can correlate a user's buys/sells/withdrawals with each other (and,
via timing + the public recipient, often back to a deposit). The ZK proof hides *which note* is spent, but
not *who asked* if they always ask the same relayer. Diversity is therefore a deployment property, not a
contract change — the contract already takes no `require_auth` on spends, so any account can submit.

**Rules of thumb**
- **Many independent relayers, chosen per request.** A client picks a *different* relayer for each spend
  (round-robin over a published set, or random). No single operator sees a user's whole history.
- **No stable client identity to the relayer.** POST only `{ call, args, proofHex, publicInputsHex }` over a
  fresh connection (ideally Tor/VPN); send no cookie, account id, API key, or `deposit` address. The relayer
  must be able to submit *without* knowing who you are.
- **Relayers must be mutually non-colluding, or minimized.** Treat the relay set like a mixnet guard set:
  more operators, run by different parties, is strictly better. A user-run relayer (submit from a throwaway,
  friendbot-funded account distinct from the note owner) is the trustless fallback when no third-party set
  is available — see the testnet demo above.
- **Decouple fee funding from identity.** A relayer's fee account should not be refilled directly from the
  user's main account (that re-links). Fund relayers from a shared/mixed source, or let users top up a
  relayer via an unlinked path.
- **Batch / delay to break timing.** Submitting spends immediately after the matching deposit leaks the link
  by timing regardless of relayer. Add jitter, or have relayers batch several users' calls.
- **Rotate recipients too.** `withdraw --to` is public and bound in the proof; reusing one payout address
  re-links withdrawals. Use a fresh recipient per withdrawal (each needs a USDC trustline or a contract
  account).

**Minimal client sketch**
```
RELAYERS = [url1, url2, url3, ...]          // published, independently operated
function submitSpend(call, args, proof, pi) {
  const r = RELAYERS[randomIndex()];        // different relayer each spend
  return fetch(r, { method: "POST", body: JSON.stringify({ call, args,
    proofHex: hex(proof), publicInputsHex: hex(pi) }) });   // no identity headers
}
```
A relayer directory can be a simple signed JSON list (operator pubkey, endpoint, fee policy); clients drop
any relayer that misbehaves (drops/censors/front-runs) — since nothing but the public proof is handed over,
a bad relayer can refuse service but cannot steal or forge.

## Privacy caveats (still open — see STATUS.md)
- **Boundary amounts are public** (deposit in / withdraw out) and the deposit is owner-signed. These two
  amounts are now restricted to a configured **denomination set** (`#9 BadDenom` otherwise), so they are
  uniform and can't re-link a deposit to a withdrawal by value; what remains is growing the real anonymity
  set *per denomination* (a large pool) and decorrelating *timing*. Set `denoms` in production.
- The relayer sees the proof + recipient; use multiple relayers / a decentralized relay set and avoid a
  single relayer that could correlate requests.
- Fresh recipients need a USDC trustline (classic Stellar) or should be contract accounts.
